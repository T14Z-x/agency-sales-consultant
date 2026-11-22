"""Visitor session authentication and conversation ownership enforcement (M4.1).

Uses opaque cryptographically random tokens stored as SHA-256 hashes in PostgreSQL
and delivered exclusively via HttpOnly cookies (never exposed in JSON or logs).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
import secrets
import uuid

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.admin_auth import allowed_origins_list, hash_session_token
from app.config import settings
from app.database import get_db
from app.models import Conversation, VisitorSession

VISITOR_SESSION_COOKIE_NAME = "visitor_session"


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def create_visitor_session(
    db: Session,
    *,
    rotated_from_id: str | None = None,
) -> tuple[VisitorSession, str]:
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    session_record = VisitorSession(
        id=uuid.uuid4().hex,
        token_hash=hash_session_token(raw_token),
        expires_at=now + timedelta(seconds=settings.visitor_session_ttl_seconds),
        rotated_from_id=rotated_from_id,
        created_at=now,
    )
    db.add(session_record)
    return session_record, raw_token


def set_visitor_session_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key=VISITOR_SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=settings.app_env.lower() == "production",
        max_age=settings.visitor_session_ttl_seconds,
        path="/",
    )


def clear_visitor_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=VISITOR_SESSION_COOKIE_NAME,
        path="/",
        samesite="lax",
        httponly=True,
        secure=settings.app_env.lower() == "production",
    )


def require_visitor_origin_check(request: Request) -> None:
    """Enforce trusted Origin/Referer on state-changing visitor endpoints."""
    allowed = set(allowed_origins_list())
    origin = request.headers.get("origin")
    if origin is not None:
        if origin not in allowed:
            raise HTTPException(status_code=403, detail="Origin not allowed")
        return

    referer = request.headers.get("referer")
    if referer:
        parsed = urlparse(referer)
        referer_origin = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
        if referer_origin not in allowed:
            raise HTTPException(status_code=403, detail="Origin not allowed")
        return

    if settings.app_env.lower() == "production":
        raise HTTPException(status_code=403, detail="Origin header required")


def _lookup_valid_session(db: Session, raw_token: str) -> VisitorSession | None:
    session_record = db.scalar(
        select(VisitorSession).where(
            VisitorSession.token_hash == hash_session_token(raw_token)
        )
    )
    if (
        session_record is None
        or session_record.revoked_at is not None
        or _as_utc(session_record.expires_at) <= datetime.now(timezone.utc)
    ):
        return None
    return session_record


def require_visitor_session(
    request: Request,
    db: Session = Depends(get_db),
) -> VisitorSession:
    raw_token = request.cookies.get(VISITOR_SESSION_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(status_code=401, detail="Visitor session required")

    session_record = _lookup_valid_session(db, raw_token)
    if session_record is None:
        raise HTTPException(status_code=401, detail="Invalid or expired visitor session")
    return session_record


def get_or_create_visitor_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> VisitorSession:
    """Reuse a valid visitor session or issue a new one when no cookie is present.

    Never silently renews an expired, revoked, or invalid cookie.
    """
    raw_token = request.cookies.get(VISITOR_SESSION_COOKIE_NAME)
    if raw_token:
        session_record = _lookup_valid_session(db, raw_token)
        if session_record is None:
            clear_visitor_session_cookie(response)
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired visitor session",
                headers={"Set-Cookie": response.headers.get("set-cookie", "")},
            )
        return session_record

    session_record, new_raw_token = create_visitor_session(db)
    set_visitor_session_cookie(response, new_raw_token)
    return session_record


def revoke_visitor_session(
    db: Session,
    session_record: VisitorSession,
    response: Response | None = None,
) -> None:
    session_record.revoked_at = datetime.now(timezone.utc)
    if response is not None:
        clear_visitor_session_cookie(response)


def rotate_visitor_session(
    db: Session,
    response: Response,
    current_session: VisitorSession,
) -> VisitorSession:
    """Atomically revoke the current session, issue a new token, and transfer ownership."""
    now = datetime.now(timezone.utc)
    revoked_result = db.execute(
        update(VisitorSession)
        .where(
            VisitorSession.id == current_session.id,
            VisitorSession.revoked_at.is_(None),
            VisitorSession.expires_at > now,
        )
        .values(revoked_at=now)
        .execution_options(synchronize_session=False)
    )
    if revoked_result.rowcount != 1:
        db.rollback()
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired visitor session",
        )
    db.expire(current_session)

    new_session, new_raw_token = create_visitor_session(
        db,
        rotated_from_id=current_session.id,
    )
    db.flush()
    db.execute(
        update(Conversation)
        .where(Conversation.visitor_session_id == current_session.id)
        .values(visitor_session_id=new_session.id)
        .execution_options(synchronize_session=False)
    )
    set_visitor_session_cookie(response, new_raw_token)
    return new_session


def require_owned_conversation(
    conversation_id: str,
    visitor_session: VisitorSession,
    db: Session,
    *,
    for_update: bool = False,
) -> Conversation:
    stmt = select(Conversation).where(Conversation.id == conversation_id)
    if for_update:
        stmt = stmt.with_for_update()
    conversation = db.execute(stmt).scalar_one_or_none()
    if (
        conversation is None
        or conversation.visitor_session_id is None
        or conversation.visitor_session_id != visitor_session.id
    ):
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation

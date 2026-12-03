from __future__ import annotations

import hashlib
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError
from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.database import get_db
from app.models import AdminSession, AdminUser, AuditLog

SESSION_COOKIE_NAME = "admin_session"
_password_hasher = PasswordHasher()


def allowed_origins_list() -> list[str]:
    return [
        origin.strip()
        for origin in settings.allowed_origins.split(",")
        if origin.strip() and origin.strip() != "*"
    ]


def hash_password(password: str) -> str:
    return _password_hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _password_hasher.verify(password_hash, password)
    except (VerifyMismatchError, InvalidHashError):
        return False


def hash_session_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def create_admin_session(db: Session, user: AdminUser) -> tuple[AdminSession, str]:
    raw_token = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    session_record = AdminSession(
        id=uuid.uuid4().hex,
        user_id=user.id,
        token_hash=hash_session_token(raw_token),
        expires_at=now + timedelta(seconds=settings.admin_session_ttl_seconds),
        created_at=now,
    )
    db.add(session_record)
    return session_record, raw_token


def set_session_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=settings.app_env.lower() == "production",
        max_age=settings.admin_session_ttl_seconds,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        samesite="lax",
        httponly=True,
        secure=settings.app_env.lower() == "production",
    )


def record_audit_event(
    db: Session,
    *,
    actor_user_id: str | None,
    action: str,
    entity_type: str,
    entity_id: str,
    metadata: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        id=uuid.uuid4().hex,
        actor_user_id=actor_user_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        metadata_json=metadata,
        created_at=datetime.now(timezone.utc),
    )
    db.add(entry)
    return entry


def require_origin_check(request: Request) -> None:
    """Enforce trusted Origin/Referer on state-changing Admin endpoints."""
    allowed = set(allowed_origins_list())
    origin = request.headers.get("origin")
    if origin is not None:
        if origin not in allowed:
            raise HTTPException(status_code=403, detail="Origin not allowed")
        return

    referer = request.headers.get("referer")
    if referer:
        parsed = urlparse(referer)
        referer_origin = (
            f"{parsed.scheme}://{parsed.netloc}"
            if parsed.scheme and parsed.netloc
            else ""
        )
        if referer_origin not in allowed:
            raise HTTPException(status_code=403, detail="Origin not allowed")
        return

    if settings.app_env.strip().lower() == "production":
        raise HTTPException(status_code=403, detail="Origin header required")


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def get_current_admin_session(
    request: Request,
    db: Session = Depends(get_db),
) -> AdminSession:
    raw_token = request.cookies.get(SESSION_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(status_code=401, detail="Authentication required")

    session_record = db.execute(
        select(AdminSession)
        .options(selectinload(AdminSession.user))
        .where(AdminSession.token_hash == hash_session_token(raw_token))
    ).scalar_one_or_none()
    if (
        session_record is None
        or session_record.revoked_at is not None
        or _as_utc(session_record.expires_at) <= datetime.now(timezone.utc)
        or session_record.user is None
        or not session_record.user.is_active
    ):
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return session_record


def _ensure_password_changed(user: AdminUser) -> None:
    if user.must_change_password:
        raise HTTPException(
            status_code=403,
            detail={
                "code": "password_change_required",
                "message": "Password change required before accessing admin endpoints.",
            },
        )


def require_operator(
    session_record: AdminSession = Depends(get_current_admin_session),
) -> AdminUser:
    if session_record.user.role not in {"admin", "operator"}:
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    _ensure_password_changed(session_record.user)
    return session_record.user


def require_admin(
    session_record: AdminSession = Depends(get_current_admin_session),
) -> AdminUser:
    if session_record.user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    _ensure_password_changed(session_record.user)
    return session_record.user

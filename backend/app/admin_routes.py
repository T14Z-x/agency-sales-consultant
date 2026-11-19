from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.admin_auth import (
    clear_session_cookie,
    create_admin_session,
    get_current_admin_session,
    record_audit_event,
    require_admin,
    require_operator,
    require_origin_check,
    set_session_cookie,
    verify_password,
)
from app.database import get_db
from app.models import (
    AdminSession,
    AdminUser,
    AuditLog,
    Conversation as ConversationRecord,
    Message as MessageRecord,
    MessageAttachment as MessageAttachmentRecord,
)
from app.storage import StorageError, delete_image

router = APIRouter(prefix="/api/admin", tags=["admin"])


class AdminLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=255)


class AdminUserResponse(BaseModel):
    id: str
    email: str
    full_name: str
    role: Literal["admin", "operator"]
    last_login_at: datetime | None = None


class AdminAttachmentDetail(BaseModel):
    id: str
    mime_type: str
    original_filename: str
    size_bytes: int
    url: str
    visual_summary: str | None = None


class AdminMessageDetail(BaseModel):
    id: str
    sequence_no: int
    role: str
    content: str
    created_at: datetime
    attachment: AdminAttachmentDetail | None = None


class AdminConversationSummary(BaseModel):
    id: str
    title: str
    status: str
    preferred_language: str
    created_at: datetime
    message_count: int
    attachment_count: int
    last_message_preview: str | None = None


class AdminConversationListResponse(BaseModel):
    items: list[AdminConversationSummary]
    total: int
    limit: int
    offset: int


class AdminConversationDetail(BaseModel):
    id: str
    title: str
    status: str
    preferred_language: str
    created_at: datetime
    messages: list[AdminMessageDetail]


class AdminOverviewResponse(BaseModel):
    total_conversations: int
    total_messages: int
    total_attachments: int
    languages: dict[str, int]
    recent_conversations: list[AdminConversationSummary]


class AuditLogItem(BaseModel):
    id: str
    actor_user_id: str | None = None
    actor_email: str | None = None
    actor_name: str | None = None
    action: str
    entity_type: str
    entity_id: str
    metadata: dict[str, Any] | None = None
    created_at: datetime


class AuditLogListResponse(BaseModel):
    items: list[AuditLogItem]
    total: int
    limit: int
    offset: int


def _serialize_user(user: AdminUser) -> AdminUserResponse:
    role: Literal["admin", "operator"] = "admin" if user.role == "admin" else "operator"
    return AdminUserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=role,
        last_login_at=user.last_login_at,
    )


def _serialize_conversation_summary(
    conversation: ConversationRecord,
) -> AdminConversationSummary:
    messages = conversation.messages
    attachment_count = sum(1 for message in messages if message.attachment is not None)
    last_preview: str | None = None
    if messages:
        raw = messages[-1].content.strip().replace("\n", " ")
        last_preview = raw[:120] + ("…" if len(raw) > 120 else "")
    return AdminConversationSummary(
        id=conversation.id,
        title=conversation.title,
        status=conversation.status,
        preferred_language=conversation.preferred_language,
        created_at=conversation.created_at,
        message_count=len(messages),
        attachment_count=attachment_count,
        last_message_preview=last_preview,
    )


@router.post("/auth/login", response_model=AdminUserResponse)
def admin_login(
    payload: AdminLoginRequest,
    response: Response,
    _: None = Depends(require_origin_check),
    db: Session = Depends(get_db),
):
    email = payload.email.strip().lower()
    user = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if (
        user is None
        or not user.is_active
        or not verify_password(user.password_hash, payload.password)
    ):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user.last_login_at = datetime.now(timezone.utc)
    _, raw_token = create_admin_session(db, user)
    record_audit_event(
        db,
        actor_user_id=user.id,
        action="auth.login",
        entity_type="admin_user",
        entity_id=user.id,
        metadata={"role": user.role},
    )
    db.commit()
    set_session_cookie(response, raw_token)
    return _serialize_user(user)


@router.post("/auth/logout")
def admin_logout(
    response: Response,
    _: None = Depends(require_origin_check),
    session_record: AdminSession = Depends(get_current_admin_session),
    db: Session = Depends(get_db),
):
    session_record.revoked_at = datetime.now(timezone.utc)
    record_audit_event(
        db,
        actor_user_id=session_record.user_id,
        action="auth.logout",
        entity_type="admin_user",
        entity_id=session_record.user_id,
    )
    db.commit()
    clear_session_cookie(response)
    return {"status": "ok"}


@router.get("/auth/me", response_model=AdminUserResponse)
def admin_me(current_user: AdminUser = Depends(require_operator)):
    return _serialize_user(current_user)


@router.get("/overview", response_model=AdminOverviewResponse)
def admin_overview(
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    total_conversations = db.scalar(select(func.count(ConversationRecord.id))) or 0
    total_messages = db.scalar(select(func.count(MessageRecord.id))) or 0
    total_attachments = db.scalar(select(func.count(MessageAttachmentRecord.id))) or 0

    lang_rows = db.execute(
        select(
            ConversationRecord.preferred_language,
            func.count(ConversationRecord.id),
        ).group_by(ConversationRecord.preferred_language)
    ).all()
    languages = {str(lang): int(count) for lang, count in lang_rows}

    recent = list(
        db.scalars(
            select(ConversationRecord)
            .options(
                selectinload(ConversationRecord.messages).selectinload(
                    MessageRecord.attachment
                )
            )
            .order_by(ConversationRecord.created_at.desc())
            .limit(5)
        ).all()
    )
    return AdminOverviewResponse(
        total_conversations=int(total_conversations),
        total_messages=int(total_messages),
        total_attachments=int(total_attachments),
        languages=languages,
        recent_conversations=[
            _serialize_conversation_summary(conv) for conv in recent
        ],
    )


@router.get("/conversations", response_model=AdminConversationListResponse)
def list_conversations(
    q: str | None = Query(default=None, max_length=100),
    preferred_language: Literal["auto", "en", "bn"] | None = None,
    has_attachments: bool | None = None,
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    filters = []
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        filters.append(
            or_(
                ConversationRecord.title.ilike(pattern),
                ConversationRecord.id.ilike(pattern),
            )
        )
    if preferred_language is not None:
        filters.append(ConversationRecord.preferred_language == preferred_language)
    if has_attachments is True:
        has_att_subq = select(MessageAttachmentRecord.conversation_id).distinct()
        filters.append(ConversationRecord.id.in_(has_att_subq))
    elif has_attachments is False:
        has_att_subq = select(MessageAttachmentRecord.conversation_id).distinct()
        filters.append(ConversationRecord.id.not_in(has_att_subq))

    count_stmt = select(func.count(ConversationRecord.id))
    list_stmt = (
        select(ConversationRecord)
        .options(
            selectinload(ConversationRecord.messages).selectinload(
                MessageRecord.attachment
            )
        )
        .order_by(ConversationRecord.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    for clause in filters:
        count_stmt = count_stmt.where(clause)
        list_stmt = list_stmt.where(clause)

    total = int(db.scalar(count_stmt) or 0)
    conversations = list(db.scalars(list_stmt).all())
    return AdminConversationListResponse(
        items=[_serialize_conversation_summary(conv) for conv in conversations],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/conversations/{conversation_id}",
    response_model=AdminConversationDetail,
)
def get_admin_conversation(
    conversation_id: str,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    conversation = db.execute(
        select(ConversationRecord)
        .options(
            selectinload(ConversationRecord.messages).selectinload(
                MessageRecord.attachment
            )
        )
        .where(ConversationRecord.id == conversation_id)
    ).scalar_one_or_none()
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")

    messages: list[AdminMessageDetail] = []
    for message in conversation.messages:
        att_detail: AdminAttachmentDetail | None = None
        if message.attachment is not None:
            att = message.attachment
            att_detail = AdminAttachmentDetail(
                id=att.id,
                mime_type=att.mime_type,
                original_filename=att.original_filename,
                size_bytes=att.size_bytes,
                url=f"/api/conversations/{att.conversation_id}/attachments/{att.id}",
                visual_summary=att.visual_summary,
            )
        messages.append(
            AdminMessageDetail(
                id=message.id,
                sequence_no=message.sequence_no,
                role=message.role,
                content=message.content,
                created_at=message.created_at,
                attachment=att_detail,
            )
        )

    return AdminConversationDetail(
        id=conversation.id,
        title=conversation.title,
        status=conversation.status,
        preferred_language=conversation.preferred_language,
        created_at=conversation.created_at,
        messages=messages,
    )


@router.delete("/conversations/{conversation_id}")
def delete_admin_conversation(
    conversation_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    conversation = db.get(ConversationRecord, conversation_id)
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")

    attachments = list(
        db.scalars(
            select(MessageAttachmentRecord).where(
                MessageAttachmentRecord.conversation_id == conversation_id
            )
        ).all()
    )
    storage_keys = [att.storage_key for att in attachments]

    for att in attachments:
        db.delete(att)
    db.delete(conversation)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="conversation.delete",
        entity_type="conversation",
        entity_id=conversation_id,
        metadata={"deleted_attachments": len(storage_keys)},
    )
    db.commit()

    for key in storage_keys:
        try:
            delete_image(key)
        except StorageError:
            pass

    return {"status": "deleted", "conversation_id": conversation_id}


@router.get("/audit-logs", response_model=AuditLogListResponse)
def list_audit_logs(
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    total = int(db.scalar(select(func.count(AuditLog.id))) or 0)
    entries = list(
        db.scalars(
            select(AuditLog)
            .options(selectinload(AuditLog.actor))
            .order_by(AuditLog.created_at.desc())
            .limit(limit)
            .offset(offset)
        ).all()
    )
    return AuditLogListResponse(
        items=[
            AuditLogItem(
                id=entry.id,
                actor_user_id=entry.actor_user_id,
                actor_email=entry.actor.email if entry.actor else None,
                actor_name=entry.actor.full_name if entry.actor else None,
                action=entry.action,
                entity_type=entry.entity_type,
                entity_id=entry.entity_id,
                metadata=entry.metadata_json,
                created_at=entry.created_at,
            )
            for entry in entries
        ],
        total=total,
        limit=limit,
        offset=offset,
    )

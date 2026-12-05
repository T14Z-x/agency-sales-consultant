from __future__ import annotations

import math
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import case, func, or_, select, text, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.admin_auth import (
    clear_session_cookie,
    create_admin_session,
    get_current_admin_session,
    hash_password,
    record_audit_event,
    require_admin,
    require_operator,
    require_origin_check,
    set_session_cookie,
    verify_password,
)
from app.config import settings
from app.database import get_db
from app.models import (
    AIProviderCredential,
    AIUsageLog,
    AdminSession,
    AdminUser,
    AppSetting,
    AuditLog,
    Conversation as ConversationRecord,
    HandoffRequest as HandoffRequestRecord,
    KnowledgeDocument as KnowledgeDocumentRecord,
    Lead as LeadRecord,
    LeadNote as LeadNoteRecord,
    Message as MessageRecord,
    MessageAttachment as MessageAttachmentRecord,
    PrivacyRequest as PrivacyRequestRecord,
    ProfileFact as ProfileFactRecord,
    PromptVersion as PromptVersionRecord,
    RateLimitEvent,
    ServiceCatalog as ServiceCatalogRecord,
)
from app.ai_config import (
    AIConfigurationError,
    KEY_ACTIVE_AI_MODEL,
    SUPPORTED_PROVIDERS,
    acquire_provider_config_lock,
    create_connection_verification_token,
    get_public_ai_config_status,
    is_approved_model,
    store_encrypted_provider_credential,
    test_gemini_connection,
    validate_candidate_api_key,
    verify_connection_verification_token,
)
from app.ai_credentials_crypto import (
    CredentialCryptoError,
    CredentialEncryptionConfigError,
    CredentialEncryptionUnavailableError,
)
from app.llm_adapter import CORE_SYSTEM_RULES
from app.prompts_manager import (
    KEY_ACTIVE_PROMPT_STYLE,
    KEY_ACTIVE_PROMPT_VERSION_ID,
    MAX_CHANGE_NOTE_CHARS,
    MAX_DESCRIPTION_CHARS,
    PromptLifecycleError,
    build_prompt_preview,
    get_prompt_runtime_status,
    publish_prompt_version,
    rollback_prompt_version,
    run_offline_prompt_tests,
    run_optional_live_prompt_test,
    validate_prompt_fields,
    validate_style_key,
)
from app.rate_limit import (
    cleanup_expired_rate_limit_counters,
    enforce_rate_limit,
    get_client_ip,
)
from app.retention import (
    delete_conversation_and_related,
    delete_lead_and_related,
    process_storage_deletion_jobs,
    run_retention_cleanup,
)
from app.sales_intelligence import recompute_lead_intelligence
from app.storage import StorageError, delete_image, read_image_bytes
from app.usage_controls import (
    KEY_DAILY_CAP,
    KEY_INPUT_COST,
    KEY_MONTHLY_CAP,
    KEY_OUTPUT_COST,
    KEY_PER_CONVERSATION_CAP,
    KEY_SPENDING_PAUSED,
    KEY_SPENDING_PROTECTION,
    KEY_WARNING_THRESHOLD_PCT,
    _acquire_budget_guard_lock,
    get_spending_settings,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


class AdminLoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=255)


class AdminUserResponse(BaseModel):
    id: str
    email: str
    full_name: str
    role: Literal["admin", "operator"]
    is_active: bool = True
    must_change_password: bool = False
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


class DailyActivityPoint(BaseModel):
    date: str
    label: str
    conversations: int
    messages: int


class AdminOverviewResponse(BaseModel):
    total_conversations: int
    total_messages: int
    total_attachments: int
    open_handoffs: int = 0
    languages: dict[str, int]
    daily_activity: list[DailyActivityPoint]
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


DivisionKey = Literal[
    "brand-creative",
    "digital-growth",
    "tech-products",
    "ai-automation",
]


class ServiceItem(BaseModel):
    id: str
    slug: str
    division: DivisionKey
    name: str
    description: str
    capabilities: list[str]
    exclusions: list[str]
    deliverables: list[str]
    engagement_models: list[str]
    requires_discovery: bool
    approval_status: Literal["draft", "approved", "archived"]
    version: int
    approved_at: datetime | None = None
    updated_at: datetime


class ServiceCreateRequest(BaseModel):
    slug: str | None = Field(default=None, max_length=64)
    division: DivisionKey = "tech-products"
    name: str = Field(min_length=2, max_length=160)
    description: str = Field(min_length=5, max_length=2000)
    capabilities: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    deliverables: list[str] = Field(default_factory=list)
    engagement_models: list[str] = Field(default_factory=lambda: ["project"])
    requires_discovery: bool = False


class ServiceUpdateRequest(BaseModel):
    division: DivisionKey | None = None
    name: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, min_length=5, max_length=2000)
    capabilities: list[str] | None = None
    exclusions: list[str] | None = None
    deliverables: list[str] | None = None
    engagement_models: list[str] | None = None
    requires_discovery: bool | None = None


class ProfileFactItem(BaseModel):
    id: str
    field_name: str
    value_text: str
    evidence_message_id: str | None = None
    evidence_quote: str | None = None
    source: str
    confidence: float
    confirmation_status: Literal["unconfirmed", "confirmed", "corrected", "rejected"]
    updated_at: datetime


class LeadNoteItem(BaseModel):
    id: str
    body: str
    author_name: str | None = None
    created_at: datetime


class LeadSummaryItem(BaseModel):
    id: str
    conversation_id: str | None = None
    contact_name: str | None = None
    contact_email: str | None = None
    company_name: str | None = None
    business_type: str | None = None
    stage: str
    fit_level: str
    intent_level: str
    readiness_level: str
    recommended_service_slug: str | None = None
    recommended_services: list[str] = Field(default_factory=list)
    requires_technical_review: bool = False
    recommendation_confidence: str
    fact_count: int
    updated_at: datetime


class LeadListResponse(BaseModel):
    items: list[LeadSummaryItem]
    total: int


class LeadDetailResponse(BaseModel):
    id: str
    conversation_id: str | None = None
    contact_name: str | None = None
    contact_email: str | None = None
    contact_phone: str | None = None
    company_name: str | None = None
    stage: str
    fit_level: str
    intent_level: str
    readiness_level: str
    recommended_service_slug: str | None = None
    recommended_services: list[str] = Field(default_factory=list)
    requires_technical_review: bool = False
    recommendation_confidence: str
    recommendation_reason: str | None = None
    missing_info: list[str]
    facts: list[ProfileFactItem]
    notes: list[LeadNoteItem]
    created_at: datetime
    updated_at: datetime


class LeadUpdateRequest(BaseModel):
    contact_name: str | None = Field(default=None, max_length=255)
    contact_email: str | None = Field(default=None, max_length=255)
    contact_phone: str | None = Field(default=None, max_length=64)
    company_name: str | None = Field(default=None, max_length=255)
    stage: Literal["new", "discovery", "qualified", "handoff", "won", "lost"] | None = None


class FactUpdateRequest(BaseModel):
    confirmation_status: Literal["unconfirmed", "confirmed", "corrected", "rejected"]
    value_text: str | None = Field(default=None, min_length=1, max_length=1000)


class LeadNoteCreateRequest(BaseModel):
    body: str = Field(min_length=1, max_length=2000)


KnowledgeCategory = Literal[
    "faq",
    "engagement_model",
    "policy",
    "process",
    "portfolio",
    "agency_profile",
]


class KnowledgeDocItem(BaseModel):
    id: str
    slug: str
    title: str
    category: KnowledgeCategory
    audience: Literal["customer_facing", "internal_only"]
    content: str
    approval_status: Literal["draft", "approved", "archived"]
    approved_at: datetime | None = None
    updated_at: datetime


class KnowledgeDocCreateRequest(BaseModel):
    slug: str | None = Field(default=None, max_length=64)
    title: str = Field(min_length=3, max_length=255)
    category: KnowledgeCategory = "faq"
    audience: Literal["customer_facing", "internal_only"] = "customer_facing"
    content: str = Field(min_length=10, max_length=8000)


class KnowledgeDocUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=3, max_length=255)
    category: KnowledgeCategory | None = None
    audience: Literal["customer_facing", "internal_only"] | None = None
    content: str | None = Field(default=None, min_length=10, max_length=8000)


class HandoffItem(BaseModel):
    id: str
    conversation_id: str
    lead_id: str | None = None
    reason: str
    status: Literal["open", "in_progress", "resolved"]
    contact_name: str | None = None
    contact_email: str | None = None
    contact_phone: str | None = None
    notes: str | None = None
    resolution_note: str | None = None
    created_at: datetime
    resolved_at: datetime | None = None


class HandoffUpdateRequest(BaseModel):
    status: Literal["open", "in_progress", "resolved"]
    resolution_note: str | None = Field(default=None, max_length=2000)


def _serialize_user(user: AdminUser) -> AdminUserResponse:
    role: Literal["admin", "operator"] = "admin" if user.role == "admin" else "operator"
    return AdminUserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=role,
        is_active=user.is_active,
        must_change_password=user.must_change_password,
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
    request: Request,
    payload: AdminLoginRequest,
    response: Response,
    _: None = Depends(require_origin_check),
    db: Session = Depends(get_db),
):
    enforce_rate_limit(
        db,
        endpoint="admin_auth_login",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_admin_login_ip_limit,
        window_seconds=settings.rl_admin_login_window_seconds,
    )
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
def admin_me(session_record: AdminSession = Depends(get_current_admin_session)):
    return _serialize_user(session_record.user)


@router.get("/overview", response_model=AdminOverviewResponse)
def admin_overview(
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    total_conversations = db.scalar(select(func.count(ConversationRecord.id))) or 0
    total_messages = db.scalar(select(func.count(MessageRecord.id))) or 0
    total_attachments = db.scalar(select(func.count(MessageAttachmentRecord.id))) or 0
    open_handoffs = (
        db.scalar(
            select(func.count(HandoffRequestRecord.id)).where(
                HandoffRequestRecord.status.in_(("open", "in_progress"))
            )
        )
        or 0
    )

    lang_rows = db.execute(
        select(
            ConversationRecord.preferred_language,
            func.count(ConversationRecord.id),
        ).group_by(ConversationRecord.preferred_language)
    ).all()
    languages = {str(lang): int(count) for lang, count in lang_rows}

    today = datetime.now(timezone.utc).date()
    day_window = [today - timedelta(days=offset) for offset in range(6, -1, -1)]
    window_start = datetime(
        day_window[0].year,
        day_window[0].month,
        day_window[0].day,
        tzinfo=timezone.utc,
    )
    conv_dates = db.scalars(
        select(ConversationRecord.created_at).where(
            ConversationRecord.created_at >= window_start
        )
    ).all()
    msg_dates = db.scalars(
        select(MessageRecord.created_at).where(
            MessageRecord.created_at >= window_start
        )
    ).all()

    conv_by_day: dict[str, int] = {d.isoformat(): 0 for d in day_window}
    msg_by_day: dict[str, int] = {d.isoformat(): 0 for d in day_window}
    for ts in conv_dates:
        key = ts.date().isoformat()
        if key in conv_by_day:
            conv_by_day[key] += 1
    for ts in msg_dates:
        key = ts.date().isoformat()
        if key in msg_by_day:
            msg_by_day[key] += 1

    daily_activity = [
        DailyActivityPoint(
            date=d.isoformat(),
            label=d.strftime("%d %b"),
            conversations=conv_by_day[d.isoformat()],
            messages=msg_by_day[d.isoformat()],
        )
        for d in day_window
    ]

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
        open_handoffs=int(open_handoffs),
        languages=languages,
        daily_activity=daily_activity,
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
                url=f"/api/admin/conversations/{att.conversation_id}/attachments/{att.id}",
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


@router.get("/conversations/{conversation_id}/attachments/{attachment_id}")
def get_admin_attachment(
    conversation_id: str,
    attachment_id: str,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    attachment = db.scalar(
        select(MessageAttachmentRecord).where(
            MessageAttachmentRecord.id == attachment_id,
            MessageAttachmentRecord.conversation_id == conversation_id,
        )
    )
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")

    try:
        data = read_image_bytes(attachment.storage_key)
    except (FileNotFoundError, StorageError) as error:
        raise HTTPException(
            status_code=404, detail="Attachment file not found"
        ) from error

    return Response(
        content=data,
        media_type=attachment.mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
            "Cache-Control": "private, no-store",
        },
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

    deleted_attachments, job_ids = delete_conversation_and_related(
        db,
        conversation,
        delete_lead=True,
    )
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="conversation.delete",
        entity_type="conversation",
        entity_id=conversation_id,
        metadata={"deleted_attachments": deleted_attachments, "deleted_lead": True},
    )
    db.commit()

    _, failed_count = process_storage_deletion_jobs(db, job_ids=job_ids)
    return {
        "status": "deleted",
        "conversation_id": conversation_id,
        "deleted_attachments": deleted_attachments,
        "pending_file_deletions": failed_count,
    }


@router.get("/audit-logs", response_model=AuditLogListResponse)
def list_audit_logs(
    action: str | None = Query(default=None, max_length=64),
    entity_id: str | None = Query(default=None, max_length=64),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    filters = []
    if action and action.strip():
        filters.append(AuditLog.action == action.strip())
    if entity_id and entity_id.strip():
        filters.append(AuditLog.entity_id == entity_id.strip())

    count_stmt = select(func.count(AuditLog.id))
    list_stmt = (
        select(AuditLog)
        .options(selectinload(AuditLog.actor))
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    for clause in filters:
        count_stmt = count_stmt.where(clause)
        list_stmt = list_stmt.where(clause)

    total = int(db.scalar(count_stmt) or 0)
    entries = list(db.scalars(list_stmt).all())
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


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug[:64] or uuid.uuid4().hex[:12]


def _serialize_service(service: ServiceCatalogRecord) -> ServiceItem:
    status: Literal["draft", "approved", "archived"] = (
        service.approval_status
        if service.approval_status in ("draft", "approved", "archived")
        else "draft"
    )
    division: DivisionKey = (
        service.division
        if service.division
        in ("brand-creative", "digital-growth", "tech-products", "ai-automation")
        else "tech-products"
    )
    return ServiceItem(
        id=service.id,
        slug=service.slug,
        division=division,
        name=service.name,
        description=service.description,
        capabilities=list(service.capabilities_json or []),
        exclusions=list(service.exclusions_json or []),
        deliverables=list(service.deliverables_json or []),
        engagement_models=list(service.engagement_models_json or ["project"]),
        requires_discovery=bool(service.requires_discovery),
        approval_status=status,
        version=service.version,
        approved_at=service.approved_at,
        updated_at=service.updated_at,
    )


@router.get("/services", response_model=list[ServiceItem])
def list_services(
    approval_status: Literal["draft", "approved", "archived"] | None = None,
    division: DivisionKey | None = None,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    stmt = select(ServiceCatalogRecord).order_by(
        ServiceCatalogRecord.division, ServiceCatalogRecord.name
    )
    if approval_status is not None:
        stmt = stmt.where(ServiceCatalogRecord.approval_status == approval_status)
    if division is not None:
        stmt = stmt.where(ServiceCatalogRecord.division == division)
    services = list(db.scalars(stmt).all())
    return [_serialize_service(svc) for svc in services]


@router.post("/services", response_model=ServiceItem, status_code=201)
def create_service(
    payload: ServiceCreateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    slug = _slugify(payload.slug or payload.name)
    existing = db.scalar(
        select(ServiceCatalogRecord).where(ServiceCatalogRecord.slug == slug)
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="Service slug already exists")

    now = datetime.now(timezone.utc)
    service = ServiceCatalogRecord(
        id=f"svc_{uuid.uuid4().hex[:12]}",
        slug=slug,
        division=payload.division,
        name=payload.name.strip(),
        description=payload.description.strip(),
        capabilities_json=[c.strip() for c in payload.capabilities if c.strip()],
        exclusions_json=[e.strip() for e in payload.exclusions if e.strip()],
        deliverables_json=[d.strip() for d in payload.deliverables if d.strip()],
        engagement_models_json=[
            m.strip() for m in payload.engagement_models if m.strip()
        ]
        or ["project"],
        requires_discovery=payload.requires_discovery,
        approval_status="draft",
        version=1,
        created_at=now,
        updated_at=now,
    )
    db.add(service)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="service.create",
        entity_type="service",
        entity_id=service.id,
        metadata={"slug": service.slug},
    )
    db.commit()
    db.refresh(service)
    return _serialize_service(service)


@router.patch("/services/{service_id}", response_model=ServiceItem)
def update_service(
    service_id: str,
    payload: ServiceUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    service = db.get(ServiceCatalogRecord, service_id)
    if service is None:
        raise HTTPException(status_code=404, detail="Service not found")

    if payload.division is not None:
        service.division = payload.division
    if payload.name is not None:
        service.name = payload.name.strip()
    if payload.description is not None:
        service.description = payload.description.strip()
    if payload.capabilities is not None:
        service.capabilities_json = [
            c.strip() for c in payload.capabilities if c.strip()
        ]
    if payload.exclusions is not None:
        service.exclusions_json = [e.strip() for e in payload.exclusions if e.strip()]
    if payload.deliverables is not None:
        service.deliverables_json = [
            d.strip() for d in payload.deliverables if d.strip()
        ]
    if payload.engagement_models is not None:
        service.engagement_models_json = [
            m.strip() for m in payload.engagement_models if m.strip()
        ] or ["project"]
    if payload.requires_discovery is not None:
        service.requires_discovery = payload.requires_discovery

    service.version += 1
    service.approval_status = "draft"
    service.approved_by = None
    service.approved_at = None
    service.updated_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="service.update",
        entity_type="service",
        entity_id=service.id,
        metadata={"version": service.version},
    )
    db.commit()
    db.refresh(service)
    return _serialize_service(service)


@router.post("/services/{service_id}/approve", response_model=ServiceItem)
def approve_service(
    service_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    service = db.get(ServiceCatalogRecord, service_id)
    if service is None:
        raise HTTPException(status_code=404, detail="Service not found")

    now = datetime.now(timezone.utc)
    service.approval_status = "approved"
    service.approved_by = current_admin.id
    service.approved_at = now
    service.updated_at = now

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="service.approve",
        entity_type="service",
        entity_id=service.id,
        metadata={"slug": service.slug, "version": service.version},
    )
    db.commit()
    db.refresh(service)
    return _serialize_service(service)


@router.post("/services/{service_id}/archive", response_model=ServiceItem)
def archive_service(
    service_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    service = db.get(ServiceCatalogRecord, service_id)
    if service is None:
        raise HTTPException(status_code=404, detail="Service not found")

    service.approval_status = "archived"
    service.updated_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="service.archive",
        entity_type="service",
        entity_id=service.id,
        metadata={"slug": service.slug},
    )
    db.commit()
    db.refresh(service)
    return _serialize_service(service)


def _serialize_lead_detail(lead: LeadRecord) -> LeadDetailResponse:
    return LeadDetailResponse(
        id=lead.id,
        conversation_id=lead.conversation_id,
        contact_name=lead.contact_name,
        contact_email=lead.contact_email,
        contact_phone=lead.contact_phone,
        company_name=lead.company_name,
        stage=lead.stage,
        fit_level=lead.fit_level,
        intent_level=lead.intent_level,
        readiness_level=lead.readiness_level,
        recommended_service_slug=lead.recommended_service_slug,
        recommended_services=list(lead.recommended_services_json or []),
        requires_technical_review=bool(lead.requires_technical_review),
        recommendation_confidence=lead.recommendation_confidence,
        recommendation_reason=lead.recommendation_reason,
        missing_info=list(lead.missing_info_json or []),
        facts=[
            ProfileFactItem(
                id=fact.id,
                field_name=fact.field_name,
                value_text=fact.value_text,
                evidence_message_id=fact.evidence_message_id,
                evidence_quote=fact.evidence_quote,
                source=fact.source,
                confidence=fact.confidence,
                confirmation_status=fact.confirmation_status,  # type: ignore[arg-type]
                updated_at=fact.updated_at,
            )
            for fact in lead.facts
        ],
        notes=[
            LeadNoteItem(
                id=note.id,
                body=note.body,
                author_name=note.author.full_name if note.author else None,
                created_at=note.created_at,
            )
            for note in lead.notes
        ],
        created_at=lead.created_at,
        updated_at=lead.updated_at,
    )


@router.get("/leads", response_model=LeadListResponse)
def list_leads(
    stage: str | None = None,
    q: str | None = Query(default=None, max_length=100),
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    stmt = (
        select(LeadRecord)
        .options(selectinload(LeadRecord.facts))
        .order_by(LeadRecord.updated_at.desc())
    )
    if stage:
        stmt = stmt.where(LeadRecord.stage == stage)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(
                LeadRecord.company_name.ilike(pattern),
                LeadRecord.contact_name.ilike(pattern),
                LeadRecord.contact_email.ilike(pattern),
                LeadRecord.id.ilike(pattern),
            )
        )
    leads = list(db.scalars(stmt).all())
    items: list[LeadSummaryItem] = []
    for lead in leads:
        biz = next(
            (
                fact.value_text
                for fact in lead.facts
                if fact.field_name == "business_type"
                and fact.confirmation_status != "rejected"
            ),
            None,
        )
        items.append(
            LeadSummaryItem(
                id=lead.id,
                conversation_id=lead.conversation_id,
                contact_name=lead.contact_name,
                contact_email=lead.contact_email,
                company_name=lead.company_name,
                business_type=biz,
                stage=lead.stage,
                fit_level=lead.fit_level,
                intent_level=lead.intent_level,
                readiness_level=lead.readiness_level,
                recommended_service_slug=lead.recommended_service_slug,
                recommended_services=list(lead.recommended_services_json or []),
                requires_technical_review=bool(lead.requires_technical_review),
                recommendation_confidence=lead.recommendation_confidence,
                fact_count=len(
                    [f for f in lead.facts if f.confirmation_status != "rejected"]
                ),
                updated_at=lead.updated_at,
            )
        )
    return LeadListResponse(items=items, total=len(items))


@router.get("/leads/{lead_id}", response_model=LeadDetailResponse)
def get_lead_detail(
    lead_id: str,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    lead = db.execute(
        select(LeadRecord)
        .options(
            selectinload(LeadRecord.facts),
            selectinload(LeadRecord.notes).selectinload(LeadNoteRecord.author),
        )
        .where(LeadRecord.id == lead_id)
    ).scalar_one_or_none()
    if lead is None:
        raise HTTPException(status_code=404, detail="Lead not found")
    return _serialize_lead_detail(lead)


@router.patch("/leads/{lead_id}", response_model=LeadDetailResponse)
def update_lead(
    lead_id: str,
    payload: LeadUpdateRequest,
    _: None = Depends(require_origin_check),
    current_user: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    lead = db.execute(
        select(LeadRecord)
        .options(
            selectinload(LeadRecord.facts),
            selectinload(LeadRecord.notes).selectinload(LeadNoteRecord.author),
        )
        .where(LeadRecord.id == lead_id)
    ).scalar_one_or_none()
    if lead is None:
        raise HTTPException(status_code=404, detail="Lead not found")

    if payload.contact_name is not None:
        lead.contact_name = payload.contact_name.strip() or None
    if payload.contact_email is not None:
        lead.contact_email = payload.contact_email.strip() or None
    if payload.contact_phone is not None:
        lead.contact_phone = payload.contact_phone.strip() or None
    if payload.company_name is not None:
        lead.company_name = payload.company_name.strip() or None
    if payload.stage is not None:
        lead.stage = payload.stage
    lead.updated_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        actor_user_id=current_user.id,
        action="lead.update",
        entity_type="lead",
        entity_id=lead.id,
        metadata={"stage": lead.stage},
    )
    db.commit()
    db.refresh(lead)
    return _serialize_lead_detail(lead)


@router.patch(
    "/leads/{lead_id}/facts/{fact_id}",
    response_model=LeadDetailResponse,
)
def update_lead_fact(
    lead_id: str,
    fact_id: str,
    payload: FactUpdateRequest,
    _: None = Depends(require_origin_check),
    current_user: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    fact = db.scalar(
        select(ProfileFactRecord).where(
            ProfileFactRecord.id == fact_id,
            ProfileFactRecord.lead_id == lead_id,
        )
    )
    if fact is None:
        raise HTTPException(status_code=404, detail="Profile fact not found")

    now = datetime.now(timezone.utc)
    if payload.value_text is not None:
        fact.value_text = payload.value_text.strip()
    fact.confirmation_status = payload.confirmation_status
    fact.source = "operator"
    fact.confidence = 1.0 if payload.confirmation_status in ("confirmed", "corrected") else 0.0
    fact.updated_by = current_user.id
    fact.updated_at = now

    lead = db.execute(
        select(LeadRecord)
        .options(
            selectinload(LeadRecord.facts),
            selectinload(LeadRecord.notes).selectinload(LeadNoteRecord.author),
        )
        .where(LeadRecord.id == lead_id)
    ).scalar_one()
    recompute_lead_intelligence(db, lead)
    lead.updated_at = now

    record_audit_event(
        db,
        actor_user_id=current_user.id,
        action="lead_fact.update",
        entity_type="profile_fact",
        entity_id=fact.id,
        metadata={
            "field_name": fact.field_name,
            "status": fact.confirmation_status,
        },
    )
    db.commit()
    db.refresh(lead)
    return _serialize_lead_detail(lead)


@router.post("/leads/{lead_id}/notes", response_model=LeadDetailResponse)
def add_lead_note(
    lead_id: str,
    payload: LeadNoteCreateRequest,
    _: None = Depends(require_origin_check),
    current_user: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    lead = db.execute(
        select(LeadRecord)
        .options(
            selectinload(LeadRecord.facts),
            selectinload(LeadRecord.notes).selectinload(LeadNoteRecord.author),
        )
        .where(LeadRecord.id == lead_id)
    ).scalar_one_or_none()
    if lead is None:
        raise HTTPException(status_code=404, detail="Lead not found")

    note = LeadNoteRecord(
        id=uuid.uuid4().hex,
        lead_id=lead.id,
        author_user_id=current_user.id,
        body=payload.body.strip(),
        created_at=datetime.now(timezone.utc),
    )
    db.add(note)
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        action="lead_note.create",
        entity_type="lead",
        entity_id=lead.id,
    )
    db.commit()
    db.refresh(lead)
    return _serialize_lead_detail(lead)


def _serialize_knowledge_doc(doc: KnowledgeDocumentRecord) -> KnowledgeDocItem:
    return KnowledgeDocItem(
        id=doc.id,
        slug=doc.slug,
        title=doc.title,
        category=doc.category,  # type: ignore[arg-type]
        audience=doc.audience,  # type: ignore[arg-type]
        content=doc.content,
        approval_status=doc.approval_status,  # type: ignore[arg-type]
        approved_at=doc.approved_at,
        updated_at=doc.updated_at,
    )


@router.get("/knowledge", response_model=list[KnowledgeDocItem])
def list_knowledge_docs(
    category: KnowledgeCategory | None = None,
    approval_status: Literal["draft", "approved", "archived"] | None = None,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    stmt = select(KnowledgeDocumentRecord).order_by(
        KnowledgeDocumentRecord.category, KnowledgeDocumentRecord.title
    )
    if category is not None:
        stmt = stmt.where(KnowledgeDocumentRecord.category == category)
    if approval_status is not None:
        stmt = stmt.where(KnowledgeDocumentRecord.approval_status == approval_status)
    docs = list(db.scalars(stmt).all())
    return [_serialize_knowledge_doc(doc) for doc in docs]


@router.post("/knowledge", response_model=KnowledgeDocItem, status_code=201)
def create_knowledge_doc(
    payload: KnowledgeDocCreateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    slug = _slugify(payload.slug or payload.title)
    existing = db.scalar(
        select(KnowledgeDocumentRecord).where(KnowledgeDocumentRecord.slug == slug)
    )
    if existing is not None:
        raise HTTPException(status_code=409, detail="Knowledge document slug already exists")

    now = datetime.now(timezone.utc)
    doc = KnowledgeDocumentRecord(
        id=f"kb_{uuid.uuid4().hex[:12]}",
        slug=slug,
        title=payload.title.strip(),
        category=payload.category,
        audience=payload.audience,
        content=payload.content.strip(),
        approval_status="draft",
        created_at=now,
        updated_at=now,
    )
    db.add(doc)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="knowledge.create",
        entity_type="knowledge_document",
        entity_id=doc.id,
        metadata={"slug": doc.slug, "category": doc.category},
    )
    db.commit()
    db.refresh(doc)
    return _serialize_knowledge_doc(doc)


@router.patch("/knowledge/{doc_id}", response_model=KnowledgeDocItem)
def update_knowledge_doc(
    doc_id: str,
    payload: KnowledgeDocUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    doc = db.get(KnowledgeDocumentRecord, doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Knowledge document not found")

    if payload.title is not None:
        doc.title = payload.title.strip()
    if payload.category is not None:
        doc.category = payload.category
    if payload.audience is not None:
        doc.audience = payload.audience
    if payload.content is not None:
        doc.content = payload.content.strip()

    doc.approval_status = "draft"
    doc.approved_by = None
    doc.approved_at = None
    doc.updated_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="knowledge.update",
        entity_type="knowledge_document",
        entity_id=doc.id,
    )
    db.commit()
    db.refresh(doc)
    return _serialize_knowledge_doc(doc)


@router.post("/knowledge/{doc_id}/approve", response_model=KnowledgeDocItem)
def approve_knowledge_doc(
    doc_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    doc = db.get(KnowledgeDocumentRecord, doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Knowledge document not found")

    now = datetime.now(timezone.utc)
    doc.approval_status = "approved"
    doc.approved_by = current_admin.id
    doc.approved_at = now
    doc.updated_at = now

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="knowledge.approve",
        entity_type="knowledge_document",
        entity_id=doc.id,
        metadata={"slug": doc.slug},
    )
    db.commit()
    db.refresh(doc)
    return _serialize_knowledge_doc(doc)


@router.post("/knowledge/{doc_id}/archive", response_model=KnowledgeDocItem)
def archive_knowledge_doc(
    doc_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    doc = db.get(KnowledgeDocumentRecord, doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Knowledge document not found")

    doc.approval_status = "archived"
    doc.updated_at = datetime.now(timezone.utc)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="knowledge.archive",
        entity_type="knowledge_document",
        entity_id=doc.id,
        metadata={"slug": doc.slug},
    )
    db.commit()
    db.refresh(doc)
    return _serialize_knowledge_doc(doc)


def _serialize_handoff(handoff: HandoffRequestRecord) -> HandoffItem:
    return HandoffItem(
        id=handoff.id,
        conversation_id=handoff.conversation_id,
        lead_id=handoff.lead_id,
        reason=handoff.reason,
        status=handoff.status,  # type: ignore[arg-type]
        contact_name=handoff.contact_name,
        contact_email=handoff.contact_email,
        contact_phone=handoff.contact_phone,
        notes=handoff.notes,
        resolution_note=handoff.resolution_note,
        created_at=handoff.created_at,
        resolved_at=handoff.resolved_at,
    )


@router.get("/handoffs", response_model=list[HandoffItem])
def list_handoffs(
    status: Literal["open", "in_progress", "resolved"] | None = None,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    stmt = select(HandoffRequestRecord).order_by(HandoffRequestRecord.created_at.desc())
    if status is not None:
        stmt = stmt.where(HandoffRequestRecord.status == status)
    handoffs = list(db.scalars(stmt).all())
    return [_serialize_handoff(item) for item in handoffs]


@router.patch("/handoffs/{handoff_id}", response_model=HandoffItem)
def update_handoff(
    handoff_id: str,
    payload: HandoffUpdateRequest,
    _: None = Depends(require_origin_check),
    current_user: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    handoff = db.get(HandoffRequestRecord, handoff_id)
    if handoff is None:
        raise HTTPException(status_code=404, detail="Handoff request not found")

    handoff.status = payload.status
    handoff.assigned_to = current_user.id
    if payload.resolution_note is not None:
        handoff.resolution_note = payload.resolution_note.strip() or None
    handoff.resolved_at = (
        datetime.now(timezone.utc) if payload.status == "resolved" else None
    )

    record_audit_event(
        db,
        actor_user_id=current_user.id,
        action="handoff.update",
        entity_type="handoff_request",
        entity_id=handoff.id,
        metadata={"status": handoff.status},
    )
    db.commit()
    db.refresh(handoff)
    return _serialize_handoff(handoff)


class AIUsagePeriodStats(BaseModel):
    requests: int
    completed: int
    failed: int
    pending: int
    unknown_usage_calls: int
    input_tokens: int
    output_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    reserved_cost_usd: float
    rate_limit_rejections: int


class AIUsageBreakdownItem(BaseModel):
    provider: str
    model: str
    operation: str
    requests: int
    failed: int
    total_tokens: int
    estimated_cost_usd: float


class AIUsageSettingsResponse(BaseModel):
    paused: bool
    emergency_pause: bool
    daily_cap_usd: float
    monthly_cap_usd: float
    per_conversation_cap_usd: float | None = None
    warning_threshold_pct: int
    pricing_configured: bool
    pricing_reason: str | None = None
    input_cost_per_1m_tokens: float | None = None
    output_cost_per_1m_tokens: float | None = None
    spending_protection_enabled: bool


class AIUsageLimitStatus(BaseModel):
    used_usd: float
    cap_usd: float
    used_pct: float
    warning_threshold_pct: int
    warning_reached: bool
    limit_reached: bool


class AIConversationLimitStatus(BaseModel):
    cap_usd: float | None = None
    warning_threshold_pct: int
    max_conversation_spend_usd: float
    max_used_pct: float
    conversations_at_warning: int
    conversations_at_limit: int
    warning_reached: bool
    limit_reached: bool


class AIUsageLimitsResponse(BaseModel):
    daily: AIUsageLimitStatus
    monthly: AIUsageLimitStatus
    per_conversation: AIConversationLimitStatus


class AIUsageSummaryResponse(BaseModel):
    today: AIUsagePeriodStats
    month: AIUsagePeriodStats
    breakdown: list[AIUsageBreakdownItem]
    settings: AIUsageSettingsResponse
    limits: AIUsageLimitsResponse


class AIUsageSettingsUpdateRequest(BaseModel):
    paused: bool | None = None
    emergency_pause: bool | None = None
    spending_protection_enabled: bool | None = None
    daily_cap_usd: float | None = Field(default=None, ge=0.0, le=1_000_000.0)
    monthly_cap_usd: float | None = Field(default=None, ge=0.0, le=10_000_000.0)
    per_conversation_cap_usd: float | None = Field(default=None, ge=0.0, le=10_000.0)
    warning_threshold_pct: int | None = Field(default=None, ge=1, le=100)
    input_cost_per_1m_tokens: float | None = Field(default=None, gt=0.0, le=10_000.0)
    output_cost_per_1m_tokens: float | None = Field(default=None, gt=0.0, le=10_000.0)

    @field_validator(
        "daily_cap_usd",
        "monthly_cap_usd",
        "per_conversation_cap_usd",
        "input_cost_per_1m_tokens",
        "output_cost_per_1m_tokens",
        mode="before",
    )
    @classmethod
    def _validate_finite_number(cls, value: object) -> float | None:
        if value is None:
            return None
        if isinstance(value, bool):
            raise ValueError("Value must be a finite number, not a boolean.")
        if isinstance(value, str):
            cleaned = value.strip()
            if not cleaned:
                raise ValueError("Value must be a finite number.")
            try:
                parsed = float(cleaned)
            except ValueError as error:
                raise ValueError("Value must be a finite number.") from error
        elif isinstance(value, (int, float)):
            parsed = float(value)
        else:
            raise ValueError("Value must be a finite number.")
        if not math.isfinite(parsed):
            raise ValueError("Value must be finite.")
        return parsed

    @field_validator("warning_threshold_pct", mode="before")
    @classmethod
    def _validate_warning_threshold_pct(cls, value: object) -> int | None:
        if value is None:
            return None
        if isinstance(value, bool) or isinstance(value, float):
            raise ValueError("Warning threshold must be an integer between 1 and 100.")
        if isinstance(value, str):
            cleaned = value.strip()
            if not cleaned:
                raise ValueError("Warning threshold must be an integer between 1 and 100.")
            try:
                return int(cleaned)
            except ValueError as error:
                raise ValueError(
                    "Warning threshold must be an integer between 1 and 100."
                ) from error
        if isinstance(value, int):
            return value
        raise ValueError("Warning threshold must be an integer between 1 and 100.")


def _compute_period_stats(db: Session, since: datetime) -> AIUsagePeriodStats:
    rows = list(
        db.scalars(select(AIUsageLog).where(AIUsageLog.created_at >= since)).all()
    )
    rl_count = int(
        db.scalar(
            select(func.count(RateLimitEvent.id)).where(
                RateLimitEvent.created_at >= since
            )
        )
        or 0
    )
    return AIUsagePeriodStats(
        requests=len(rows),
        completed=sum(1 for r in rows if r.status == "completed"),
        failed=sum(1 for r in rows if r.status == "failed"),
        pending=sum(1 for r in rows if r.status == "pending"),
        unknown_usage_calls=sum(
            1
            for r in rows
            if r.status == "completed" and r.error_code == "usage_metadata_missing"
        ),
        input_tokens=sum(int(r.input_tokens or 0) for r in rows),
        output_tokens=sum(int(r.output_tokens or 0) for r in rows),
        total_tokens=sum(
            int(r.total_tokens if r.total_tokens is not None else (r.input_tokens or 0) + (r.output_tokens or 0))
            for r in rows
        ),
        estimated_cost_usd=round(
            sum(float(r.estimated_cost_usd or 0) for r in rows if r.status == "completed"),
            6,
        ),
        reserved_cost_usd=round(
            sum(float(r.reserved_cost_usd or 0) for r in rows if r.status == "pending"),
            6,
        ),
        rate_limit_rejections=rl_count,
    )


def _serialize_ai_usage_settings(db: Session) -> AIUsageSettingsResponse:
    snap = get_spending_settings(db)
    return AIUsageSettingsResponse(
        paused=snap.paused,
        emergency_pause=snap.paused,
        daily_cap_usd=snap.daily_cap_usd,
        monthly_cap_usd=snap.monthly_cap_usd,
        per_conversation_cap_usd=snap.per_conversation_cap_usd,
        warning_threshold_pct=snap.warning_threshold_pct,
        pricing_configured=snap.pricing.configured,
        pricing_reason=snap.pricing.reason,
        input_cost_per_1m_tokens=snap.pricing.input_cost_per_1m,
        output_cost_per_1m_tokens=snap.pricing.output_cost_per_1m,
        spending_protection_enabled=snap.spending_protection_enabled,
    )


def _build_limit_status(
    *,
    used_usd: float,
    cap_usd: float,
    warning_threshold_pct: int,
    protection_enabled: bool,
) -> AIUsageLimitStatus:
    rounded_used = round(max(0.0, used_usd), 6)
    if cap_usd > 0:
        used_pct = round(min(100.0, max(0.0, (rounded_used / cap_usd) * 100.0)), 2)
    else:
        used_pct = 100.0 if (protection_enabled or rounded_used > 0) else 0.0
    limit_reached = bool(protection_enabled and rounded_used >= cap_usd)
    warning_reached = bool(
        protection_enabled and (limit_reached or used_pct >= warning_threshold_pct)
    )
    return AIUsageLimitStatus(
        used_usd=rounded_used,
        cap_usd=cap_usd,
        used_pct=used_pct,
        warning_threshold_pct=warning_threshold_pct,
        warning_reached=warning_reached,
        limit_reached=limit_reached,
    )


@router.get("/ai-usage/summary", response_model=AIUsageSummaryResponse)
def get_ai_usage_summary(
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    if cleanup_expired_rate_limit_counters(db) > 0:
        db.commit()
    now = datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)

    month_rows = list(
        db.scalars(select(AIUsageLog).where(AIUsageLog.created_at >= month_start)).all()
    )
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}
    for r in month_rows:
        key = (r.provider, r.model, r.operation)
        bucket = grouped.setdefault(
            key,
            {
                "provider": r.provider,
                "model": r.model,
                "operation": r.operation,
                "requests": 0,
                "failed": 0,
                "total_tokens": 0,
                "estimated_cost_usd": 0.0,
            },
        )
        bucket["requests"] += 1
        if r.status == "failed":
            bucket["failed"] += 1
        bucket["total_tokens"] += int(
            r.total_tokens
            if r.total_tokens is not None
            else (r.input_tokens or 0) + (r.output_tokens or 0)
        )
        if r.status == "completed":
            bucket["estimated_cost_usd"] += float(r.estimated_cost_usd or 0)

    conv_spend: dict[str, float] = {}
    conv_rows = db.execute(
        select(
            AIUsageLog.conversation_id,
            func.coalesce(
                func.sum(
                    case(
                        (AIUsageLog.status == "completed", AIUsageLog.estimated_cost_usd),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (AIUsageLog.status == "pending", AIUsageLog.reserved_cost_usd),
                        else_=0,
                    )
                ),
                0,
            ),
        )
        .where(
            AIUsageLog.conversation_id.is_not(None),
            AIUsageLog.status.in_(("completed", "pending")),
        )
        .group_by(AIUsageLog.conversation_id)
    ).all()
    for cid, completed_sum, pending_sum in conv_rows:
        if cid:
            conv_spend[str(cid)] = float(completed_sum or 0) + float(pending_sum or 0)

    breakdown = [
        AIUsageBreakdownItem(
            **{**item, "estimated_cost_usd": round(item["estimated_cost_usd"], 6)}
        )
        for item in sorted(
            grouped.values(),
            key=lambda x: (-x["requests"], x["operation"]),
        )
    ]

    today_stats = _compute_period_stats(db, day_start)
    month_stats = _compute_period_stats(db, month_start)
    serialized_settings = _serialize_ai_usage_settings(db)

    daily_limit = _build_limit_status(
        used_usd=today_stats.estimated_cost_usd + today_stats.reserved_cost_usd,
        cap_usd=serialized_settings.daily_cap_usd,
        warning_threshold_pct=serialized_settings.warning_threshold_pct,
        protection_enabled=serialized_settings.spending_protection_enabled,
    )
    monthly_limit = _build_limit_status(
        used_usd=month_stats.estimated_cost_usd + month_stats.reserved_cost_usd,
        cap_usd=serialized_settings.monthly_cap_usd,
        warning_threshold_pct=serialized_settings.warning_threshold_pct,
        protection_enabled=serialized_settings.spending_protection_enabled,
    )

    max_conv_spend = round(max(conv_spend.values(), default=0.0), 6)
    conv_cap = serialized_settings.per_conversation_cap_usd
    conv_at_warning = 0
    conv_at_limit = 0
    max_conv_pct = 0.0
    if conv_cap is not None and serialized_settings.spending_protection_enabled:
        if conv_cap > 0:
            max_conv_pct = round(min(100.0, (max_conv_spend / conv_cap) * 100.0), 2)
        elif conv_spend:
            max_conv_pct = 100.0
        for spend in conv_spend.values():
            pct = (
                100.0
                if conv_cap == 0
                else min(100.0, (spend / conv_cap) * 100.0)
            )
            if spend >= conv_cap:
                conv_at_limit += 1
                conv_at_warning += 1
            elif pct >= serialized_settings.warning_threshold_pct:
                conv_at_warning += 1

    per_conversation_limit = AIConversationLimitStatus(
        cap_usd=conv_cap,
        warning_threshold_pct=serialized_settings.warning_threshold_pct,
        max_conversation_spend_usd=max_conv_spend,
        max_used_pct=max_conv_pct,
        conversations_at_warning=conv_at_warning,
        conversations_at_limit=conv_at_limit,
        warning_reached=conv_at_warning > 0,
        limit_reached=conv_at_limit > 0,
    )

    return AIUsageSummaryResponse(
        today=today_stats,
        month=month_stats,
        breakdown=breakdown,
        settings=serialized_settings,
        limits=AIUsageLimitsResponse(
            daily=daily_limit,
            monthly=monthly_limit,
            per_conversation=per_conversation_limit,
        ),
    )


def _upsert_app_setting(
    db: Session,
    *,
    key: str,
    value: str,
    user_id: str,
    now: datetime,
) -> None:
    row = db.get(AppSetting, key)
    if row is None:
        db.add(
            AppSetting(
                key=key,
                value=value,
                updated_by=user_id,
                updated_at=now,
            )
        )
    else:
        row.value = value
        row.updated_by = user_id
        row.updated_at = now


@router.patch("/ai-usage/settings", response_model=AIUsageSettingsResponse)
def update_ai_usage_settings(
    payload: AIUsageSettingsUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    if (
        payload.paused is not None
        and payload.emergency_pause is not None
        and payload.paused != payload.emergency_pause
    ):
        raise HTTPException(
            status_code=422,
            detail="Conflicting values for paused and emergency_pause.",
        )

    now = datetime.now(timezone.utc)
    _acquire_budget_guard_lock(db)
    before = _serialize_ai_usage_settings(db)

    next_paused = (
        payload.paused if payload.paused is not None else payload.emergency_pause
    )
    if next_paused is not None:
        _upsert_app_setting(
            db,
            key=KEY_SPENDING_PAUSED,
            value="true" if next_paused else "false",
            user_id=current_admin.id,
            now=now,
        )
    if payload.spending_protection_enabled is not None:
        _upsert_app_setting(
            db,
            key=KEY_SPENDING_PROTECTION,
            value="true" if payload.spending_protection_enabled else "false",
            user_id=current_admin.id,
            now=now,
        )
    if payload.daily_cap_usd is not None:
        _upsert_app_setting(
            db,
            key=KEY_DAILY_CAP,
            value=str(payload.daily_cap_usd),
            user_id=current_admin.id,
            now=now,
        )
    if payload.monthly_cap_usd is not None:
        _upsert_app_setting(
            db,
            key=KEY_MONTHLY_CAP,
            value=str(payload.monthly_cap_usd),
            user_id=current_admin.id,
            now=now,
        )
    if "per_conversation_cap_usd" in payload.model_fields_set:
        _upsert_app_setting(
            db,
            key=KEY_PER_CONVERSATION_CAP,
            value=(
                "none"
                if payload.per_conversation_cap_usd is None
                else str(payload.per_conversation_cap_usd)
            ),
            user_id=current_admin.id,
            now=now,
        )
    if payload.warning_threshold_pct is not None:
        _upsert_app_setting(
            db,
            key=KEY_WARNING_THRESHOLD_PCT,
            value=str(payload.warning_threshold_pct),
            user_id=current_admin.id,
            now=now,
        )
    if payload.input_cost_per_1m_tokens is not None:
        _upsert_app_setting(
            db,
            key=KEY_INPUT_COST,
            value=str(payload.input_cost_per_1m_tokens),
            user_id=current_admin.id,
            now=now,
        )
    if payload.output_cost_per_1m_tokens is not None:
        _upsert_app_setting(
            db,
            key=KEY_OUTPUT_COST,
            value=str(payload.output_cost_per_1m_tokens),
            user_id=current_admin.id,
            now=now,
        )

    db.flush()
    after = _serialize_ai_usage_settings(db)

    tracked_fields = (
        "paused",
        "spending_protection_enabled",
        "daily_cap_usd",
        "monthly_cap_usd",
        "per_conversation_cap_usd",
        "warning_threshold_pct",
        "input_cost_per_1m_tokens",
        "output_cost_per_1m_tokens",
    )
    changes: dict[str, dict[str, Any]] = {}
    for field in tracked_fields:
        prev_val = getattr(before, field)
        new_val = getattr(after, field)
        if prev_val != new_val:
            changes[field] = {"previous": prev_val, "new": new_val}

    if changes:
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="ai_usage.settings_update",
            entity_type="app_settings",
            entity_id="ai_usage",
            metadata={"changes": changes},
        )
    db.commit()
    return after


@router.get("/ai-usage/audit-history", response_model=AuditLogListResponse)
def get_ai_usage_audit_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    filters = (
        AuditLog.action == "ai_usage.settings_update",
        AuditLog.entity_id == "ai_usage",
    )
    total = int(db.scalar(select(func.count(AuditLog.id)).where(*filters)) or 0)
    entries = list(
        db.scalars(
            select(AuditLog)
            .options(selectinload(AuditLog.actor))
            .where(*filters)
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


class AIProviderConfigResponse(BaseModel):
    provider: str
    model: str
    model_source: Literal["database", "environment"]
    approved_models: list[str]
    api_key_configured: bool
    api_key_source: Literal["database", "environment", "none"]
    masked_api_key: str | None = None
    encryption_configured: bool
    connection_status: Literal[
        "tested_passed",
        "tested_failed",
        "configured_untested",
        "not_configured",
    ]
    credential_updated_at: datetime | None = None
    credential_last_tested_at: datetime | None = None
    credential_last_test_status: str | None = None


class AIConnectionTestRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    provider: str = "google"
    api_key: str
    model: str | None = Field(default=None, max_length=64)


class AIConnectionTestResponse(BaseModel):
    ok: bool
    status: Literal["passed", "failed"]
    category: str
    message: str
    provider: str
    model: str
    tested_at: datetime
    verification_token: str | None = None


class AICredentialActivateRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    provider: str = "google"
    api_key: str
    verification_token: str = Field(min_length=16, max_length=128)
    model: str | None = Field(default=None, max_length=64)


def _validate_api_key_or_422(api_key: str) -> str:
    try:
        return validate_candidate_api_key(api_key)
    except ValueError as error:
        raise HTTPException(
            status_code=422,
            detail=[
                {
                    "loc": ["body", "api_key"],
                    "msg": str(error),
                    "type": "value_error",
                }
            ],
        ) from error


class AIModelUpdateRequest(BaseModel):
    provider: str = "google"
    model: str = Field(min_length=1, max_length=64)


def _serialize_ai_provider_config(db: Session) -> AIProviderConfigResponse:
    try:
        status = get_public_ai_config_status(db)
    except AIConfigurationError as error:
        raise HTTPException(
            status_code=503,
            detail="AI provider configuration is currently invalid or unavailable.",
        ) from error
    return AIProviderConfigResponse(
        provider=status.provider,
        model=status.model,
        model_source=status.model_source,
        approved_models=list(status.approved_models),
        api_key_configured=status.api_key_configured,
        api_key_source=status.api_key_source,
        masked_api_key=status.masked_api_key,
        encryption_configured=status.encryption_configured,
        connection_status=status.connection_status,
        credential_updated_at=status.credential_updated_at,
        credential_last_tested_at=status.credential_last_tested_at,
        credential_last_test_status=status.credential_last_test_status,
    )


def _validate_provider_and_model(
    db: Session,
    *,
    provider: str,
    model: str | None,
) -> tuple[str, str]:
    normalized_provider = (provider or "").strip().lower()
    if normalized_provider not in SUPPORTED_PROVIDERS:
        raise HTTPException(status_code=422, detail="Unsupported AI provider.")
    if model is None:
        resolved = _serialize_ai_provider_config(db).model
    else:
        resolved = model.strip()
    if not is_approved_model(normalized_provider, resolved):
        raise HTTPException(
            status_code=422,
            detail="Selected AI model is not in the approved allowlist.",
        )
    return normalized_provider, resolved


@router.get("/ai-config", response_model=AIProviderConfigResponse)
def get_ai_provider_config(
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    return _serialize_ai_provider_config(db)


@router.post("/ai-config/test-connection", response_model=AIConnectionTestResponse)
def test_ai_provider_connection(
    payload: AIConnectionTestRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    enforce_rate_limit(
        db,
        endpoint="admin_ai_config_test",
        scope_type="admin_user",
        scope_id=current_admin.id,
        limit=settings.rl_ai_config_test_limit,
        window_seconds=settings.rl_ai_config_test_window_seconds,
    )
    cleaned_key = _validate_api_key_or_422(payload.api_key)
    provider, target_model = _validate_provider_and_model(
        db,
        provider=payload.provider,
        model=payload.model,
    )
    try:
        result = test_gemini_connection(
            api_key=cleaned_key,
            model=target_model,
            provider=provider,
        )
    except (AIConfigurationError, ValueError) as error:
        raise HTTPException(
            status_code=422,
            detail="Invalid AI provider or model selection.",
        ) from error

    verification_token: str | None = None
    if result.ok:
        verification_token = create_connection_verification_token(
            actor_user_id=current_admin.id,
            provider=provider,
            model=target_model,
            api_key=cleaned_key,
            tested_at=result.tested_at,
        )

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="ai_config.connection_test",
        entity_type="ai_provider_credentials",
        entity_id=provider,
        metadata={
            "provider": provider,
            "model": target_model,
            "status": result.status,
            "category": result.category,
        },
    )
    db.commit()

    return AIConnectionTestResponse(
        ok=result.ok,
        status=result.status,
        category=result.category,
        message=result.message,
        provider=result.provider,
        model=result.model,
        tested_at=result.tested_at,
        verification_token=verification_token,
    )


@router.post("/ai-config/credentials", response_model=AIProviderConfigResponse)
def activate_ai_provider_credential(
    payload: AICredentialActivateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    acquire_provider_config_lock(db)
    cleaned_key = _validate_api_key_or_422(payload.api_key)
    provider, target_model = _validate_provider_and_model(
        db,
        provider=payload.provider,
        model=payload.model,
    )
    tested_at = verify_connection_verification_token(
        payload.verification_token,
        actor_user_id=current_admin.id,
        provider=provider,
        model=target_model,
        api_key=cleaned_key,
    )
    if tested_at is None:
        raise HTTPException(
            status_code=400,
            detail=(
                "Connection test verification is missing, expired, or does not match "
                "the submitted API key and model. Run Test Connection again before activating."
            ),
        )

    now = datetime.now(timezone.utc)
    before = _serialize_ai_provider_config(db)

    try:
        store_encrypted_provider_credential(
            db,
            provider=provider,
            plaintext_api_key=cleaned_key,
            updated_by=current_admin.id,
            last_tested_at=tested_at,
            last_test_status="passed",
        )
    except CredentialEncryptionUnavailableError as error:
        db.rollback()
        raise HTTPException(
            status_code=503,
            detail="Credential encryption key is not configured on the backend.",
        ) from error
    except (CredentialEncryptionConfigError, CredentialCryptoError, AIConfigurationError) as error:
        db.rollback()
        raise HTTPException(
            status_code=503,
            detail="Credential encryption configuration is invalid.",
        ) from error

    if payload.model is not None:
        _upsert_app_setting(
            db,
            key=KEY_ACTIVE_AI_MODEL,
            value=target_model,
            user_id=current_admin.id,
            now=now,
        )

    db.flush()
    after = _serialize_ai_provider_config(db)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="ai_config.credential_activate",
        entity_type="ai_provider_credentials",
        entity_id=provider,
        metadata={
            "provider": provider,
            "model": after.model,
            "previous_source": before.api_key_source,
            "new_source": after.api_key_source,
            "masked_key": after.masked_api_key,
            "previous_model": before.model,
            "new_model": after.model,
            "tested_at": tested_at.isoformat(),
        },
    )
    db.commit()
    return after


@router.patch("/ai-config/model", response_model=AIProviderConfigResponse)
def update_ai_provider_model(
    payload: AIModelUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    provider, target_model = _validate_provider_and_model(
        db,
        provider=payload.provider,
        model=payload.model,
    )
    now = datetime.now(timezone.utc)
    acquire_provider_config_lock(db)
    before = _serialize_ai_provider_config(db)

    _upsert_app_setting(
        db,
        key=KEY_ACTIVE_AI_MODEL,
        value=target_model,
        user_id=current_admin.id,
        now=now,
    )
    if before.model != target_model:
        credential = db.get(AIProviderCredential, provider)
        if credential is not None:
            credential.last_tested_at = None
            credential.last_test_status = None
    db.flush()
    after = _serialize_ai_provider_config(db)

    if before.model != after.model:
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="ai_config.model_update",
            entity_type="app_settings",
            entity_id="ai_config",
            metadata={
                "provider": provider,
                "changes": {
                    "model": {
                        "previous": before.model,
                        "new": after.model,
                    }
                },
            },
        )
    db.commit()
    return after


@router.get("/ai-config/audit-history", response_model=AuditLogListResponse)
def get_ai_provider_audit_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    filters = (
        AuditLog.action.in_(
            (
                "ai_config.connection_test",
                "ai_config.credential_activate",
                "ai_config.model_update",
            )
        ),
    )
    total = int(db.scalar(select(func.count(AuditLog.id)).where(*filters)) or 0)
    entries = list(
        db.scalars(
            select(AuditLog)
            .options(selectinload(AuditLog.actor))
            .where(*filters)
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


class PrivacyRequestItem(BaseModel):
    id: str
    conversation_id: str | None
    request_type: str
    status: str
    contact_email: str | None
    notes: str | None
    handled_by: str | None
    created_at: datetime
    completed_at: datetime | None
    cleanup_status: Literal["not_applicable", "completed", "pending_retry"] = "not_applicable"
    pending_file_deletions: int = 0


class PrivacyRequestUpdateRequest(BaseModel):
    status: Literal["completed", "rejected"]
    notes: str | None = Field(default=None, max_length=1000)


class RetentionRunRequest(BaseModel):
    dry_run: bool = True


class RetentionRunResponse(BaseModel):
    dry_run: bool
    orphan_uploads_deleted: int
    expired_visitor_sessions_deleted: int
    expired_admin_sessions_deleted: int
    inactive_conversations_deleted: int
    pending_storage_deletions: int
    storage_deletions_completed: int
    storage_deletions_failed: int


@router.delete("/leads/{lead_id}")
def delete_admin_lead(
    lead_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    lead = db.get(LeadRecord, lead_id)
    if lead is None:
        raise HTTPException(status_code=404, detail="Lead not found")

    delete_lead_and_related(db, lead)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="lead.delete",
        entity_type="lead",
        entity_id=lead_id,
    )
    db.commit()
    return {"deleted": True, "id": lead_id}


@router.get("/privacy-requests", response_model=list[PrivacyRequestItem])
def list_privacy_requests(
    status: Literal["open", "completed", "rejected"] | None = None,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    stmt = select(PrivacyRequestRecord).order_by(PrivacyRequestRecord.created_at.desc())
    if status is not None:
        stmt = stmt.where(PrivacyRequestRecord.status == status)
    rows = list(db.scalars(stmt).all())
    return [
        PrivacyRequestItem(
            id=r.id,
            conversation_id=r.conversation_id,
            request_type=r.request_type,
            status=r.status,
            contact_email=r.contact_email,
            notes=r.notes,
            handled_by=r.handled_by,
            created_at=r.created_at,
            completed_at=r.completed_at,
        )
        for r in rows
    ]


@router.patch("/privacy-requests/{request_id}", response_model=PrivacyRequestItem)
def resolve_privacy_request(
    request_id: str,
    payload: PrivacyRequestUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    req_row = db.execute(
        select(PrivacyRequestRecord)
        .where(PrivacyRequestRecord.id == request_id)
        .with_for_update()
    ).scalar_one_or_none()
    if req_row is None:
        raise HTTPException(status_code=404, detail="Privacy request not found")

    if req_row.status != "open":
        raise HTTPException(
            status_code=409,
            detail=f"Privacy request is already {req_row.status} and cannot be modified.",
        )

    job_ids: list[str] = []
    if (
        payload.status == "completed"
        and req_row.request_type == "delete"
        and req_row.conversation_id is not None
    ):
        conv = db.get(ConversationRecord, req_row.conversation_id)
        if conv is not None:
            _, job_ids = delete_conversation_and_related(
                db, conv, delete_lead=True
            )

    now = datetime.now(timezone.utc)
    req_row.status = payload.status
    req_row.handled_by = current_admin.id
    req_row.completed_at = now
    if payload.notes is not None:
        req_row.notes = payload.notes.strip() or None

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action=f"privacy_request.{payload.status}",
        entity_type="privacy_request",
        entity_id=req_row.id,
        metadata={"request_type": req_row.request_type, "queued_file_jobs": len(job_ids)},
    )
    db.commit()
    db.refresh(req_row)

    cleanup_status: Literal["not_applicable", "completed", "pending_retry"] = "not_applicable"
    pending_file_deletions = 0
    if payload.status == "completed" and req_row.request_type == "delete":
        _, failed_count = process_storage_deletion_jobs(db, job_ids=job_ids)
        pending_file_deletions = failed_count
        cleanup_status = "pending_retry" if failed_count > 0 else "completed"

    return PrivacyRequestItem(
        id=req_row.id,
        conversation_id=req_row.conversation_id,
        request_type=req_row.request_type,
        status=req_row.status,
        contact_email=req_row.contact_email,
        notes=req_row.notes,
        handled_by=req_row.handled_by,
        created_at=req_row.created_at,
        completed_at=req_row.completed_at,
        cleanup_status=cleanup_status,
        pending_file_deletions=pending_file_deletions,
    )


@router.post("/retention/run", response_model=RetentionRunResponse)
def run_admin_retention_cleanup(
    payload: RetentionRunRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    summary = run_retention_cleanup(db, dry_run=payload.dry_run)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="retention.run",
        entity_type="retention",
        entity_id="policy",
        metadata={
            "dry_run": summary.dry_run,
            "orphan_uploads_deleted": summary.orphan_uploads_deleted,
            "expired_visitor_sessions_deleted": summary.expired_visitor_sessions_deleted,
            "expired_admin_sessions_deleted": summary.expired_admin_sessions_deleted,
            "inactive_conversations_deleted": summary.inactive_conversations_deleted,
            "pending_storage_deletions": summary.pending_storage_deletions,
            "storage_deletions_completed": summary.storage_deletions_completed,
            "storage_deletions_failed": summary.storage_deletions_failed,
        },
    )
    db.commit()
    return RetentionRunResponse(
        dry_run=summary.dry_run,
        orphan_uploads_deleted=summary.orphan_uploads_deleted,
        expired_visitor_sessions_deleted=summary.expired_visitor_sessions_deleted,
        expired_admin_sessions_deleted=summary.expired_admin_sessions_deleted,
        inactive_conversations_deleted=summary.inactive_conversations_deleted,
        pending_storage_deletions=summary.pending_storage_deletions,
        storage_deletions_completed=summary.storage_deletions_completed,
        storage_deletions_failed=summary.storage_deletions_failed,
    )


# ---------------------------------------------------------------------------
# Prompt / Tone Management (ISS-06 Phase 2)
# ---------------------------------------------------------------------------


class PromptVersionItem(BaseModel):
    id: str
    style_key: str
    version: int
    title: str
    description: str | None = None
    tone_instruction: str
    language_auto: str
    language_en: str
    language_bn: str
    status: str
    validation_passed: bool
    test_passed: bool
    last_tested_at: datetime | None = None
    change_note: str | None = None
    created_by: str | None = None
    approved_by: str | None = None
    published_by: str | None = None
    created_at: datetime
    approved_at: datetime | None = None
    published_at: datetime | None = None


class PromptOverviewResponse(BaseModel):
    active_style_key: str
    active_version_id: str | None = None
    fallback_active: bool
    fallback_reason: str | None = None
    protected_core_rules: str
    versions: list[PromptVersionItem]


class PromptVersionCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION_CHARS)
    tone_instruction: str = Field(min_length=1)
    language_auto: str = Field(min_length=1)
    language_en: str = Field(min_length=1)
    language_bn: str = Field(min_length=1)
    change_note: str | None = Field(default=None, max_length=MAX_CHANGE_NOTE_CHARS)


class PromptVersionUpdateRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION_CHARS)
    tone_instruction: str | None = Field(default=None, min_length=1)
    language_auto: str | None = Field(default=None, min_length=1)
    language_en: str | None = Field(default=None, min_length=1)
    language_bn: str | None = Field(default=None, min_length=1)
    change_note: str | None = Field(default=None, max_length=MAX_CHANGE_NOTE_CHARS)


class PromptValidateResponse(BaseModel):
    version_id: str
    validation_passed: bool
    errors: list[str]


class PromptPreviewRequest(BaseModel):
    preferred_language: Literal["auto", "en", "bn"] = "auto"
    sample_sales_context: str | None = None
    has_image: bool = False


class PromptPreviewResponse(BaseModel):
    version_id: str
    preferred_language: Literal["auto", "en", "bn"]
    assembled_system_instruction: str


class PromptTestRequest(BaseModel):
    run_live_test: bool = False


class PromptTestCheck(BaseModel):
    name: str
    passed: bool
    detail: str


class PromptTestResponse(BaseModel):
    version_id: str
    test_passed: bool
    checks: list[PromptTestCheck]
    live_test_executed: bool = False
    live_sample_reply: str | None = None


def _serialize_prompt_version(row: PromptVersionRecord) -> PromptVersionItem:
    return PromptVersionItem(
        id=row.id,
        style_key=row.style_key,
        version=row.version,
        title=row.title,
        description=row.description,
        tone_instruction=row.tone_instruction,
        language_auto=row.language_auto,
        language_en=row.language_en,
        language_bn=row.language_bn,
        status=row.status,
        validation_passed=row.validation_passed,
        test_passed=row.test_passed,
        last_tested_at=row.last_tested_at,
        change_note=row.change_note,
        created_by=row.created_by,
        approved_by=row.approved_by,
        published_by=row.published_by,
        created_at=row.created_at,
        approved_at=row.approved_at,
        published_at=row.published_at,
    )


@router.get("/prompts", response_model=PromptOverviewResponse)
def list_prompts(
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    fallback_active, fallback_reason, active_version_id = get_prompt_runtime_status(db)
    active_style_row = db.get(AppSetting, KEY_ACTIVE_PROMPT_STYLE)
    versions = list(
        db.scalars(
            select(PromptVersionRecord).order_by(
                PromptVersionRecord.style_key.asc(),
                PromptVersionRecord.version.desc(),
            )
        ).all()
    )
    return PromptOverviewResponse(
        active_style_key=(
            active_style_row.value
            if not fallback_active and active_style_row is not None and active_style_row.value
            else settings.llm_prompt_style
        ),
        active_version_id=None if fallback_active else active_version_id,
        fallback_active=fallback_active,
        fallback_reason=fallback_reason,
        protected_core_rules=CORE_SYSTEM_RULES,
        versions=[_serialize_prompt_version(v) for v in versions],
    )


@router.get("/prompts/versions/{version_id}", response_model=PromptVersionItem)
def get_prompt_version(
    version_id: str,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    row = db.get(PromptVersionRecord, version_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")
    return _serialize_prompt_version(row)


@router.get("/prompts/{style_key}", response_model=list[PromptVersionItem])
def list_prompt_versions_by_style(
    style_key: str,
    _: AdminUser = Depends(require_operator),
    db: Session = Depends(get_db),
):
    try:
        normalized = validate_style_key(style_key)
    except PromptLifecycleError as err:
        raise HTTPException(status_code=err.status_code, detail=err.detail) from err
    rows = list(
        db.scalars(
            select(PromptVersionRecord)
            .where(PromptVersionRecord.style_key == normalized)
            .order_by(PromptVersionRecord.version.desc())
        ).all()
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Prompt style not found")
    return [_serialize_prompt_version(r) for r in rows]


@router.post(
    "/prompts/{style_key}/versions",
    response_model=PromptVersionItem,
    status_code=201,
)
def create_prompt_draft(
    style_key: str,
    payload: PromptVersionCreateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        normalized = validate_style_key(style_key)
    except PromptLifecycleError as err:
        raise HTTPException(status_code=err.status_code, detail=err.detail) from err

    valid, val_errors = validate_prompt_fields(
        style_key=normalized,
        title=payload.title,
        tone_instruction=payload.tone_instruction,
        language_auto=payload.language_auto,
        language_en=payload.language_en,
        language_bn=payload.language_bn,
    )
    if not valid:
        raise HTTPException(status_code=422, detail=" ".join(val_errors))

    latest_version = db.scalar(
        select(func.max(PromptVersionRecord.version)).where(
            PromptVersionRecord.style_key == normalized
        )
    )
    next_version = int(latest_version or 0) + 1
    row = PromptVersionRecord(
        id=uuid.uuid4().hex,
        style_key=normalized,
        version=next_version,
        title=payload.title.strip(),
        description=payload.description.strip() if payload.description else None,
        tone_instruction=payload.tone_instruction.strip(),
        language_auto=payload.language_auto.strip(),
        language_en=payload.language_en.strip(),
        language_bn=payload.language_bn.strip(),
        status="draft",
        validation_passed=True,
        test_passed=False,
        change_note=payload.change_note.strip() if payload.change_note else None,
        created_by=current_admin.id,
        created_at=datetime.now(timezone.utc),
    )
    db.add(row)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.draft_created",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={"style_key": normalized, "version": next_version},
    )
    db.commit()
    db.refresh(row)
    return _serialize_prompt_version(row)


@router.patch("/prompts/versions/{version_id}", response_model=PromptVersionItem)
def update_prompt_draft(
    version_id: str,
    payload: PromptVersionUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.scalar(
        select(PromptVersionRecord)
        .where(PromptVersionRecord.id == version_id)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")
    if row.status != "draft":
        raise HTTPException(
            status_code=409,
            detail=f"Only draft versions can be edited (current status: {row.status}).",
        )

    new_title = payload.title.strip() if payload.title is not None else row.title
    new_tone = (
        payload.tone_instruction.strip()
        if payload.tone_instruction is not None
        else row.tone_instruction
    )
    new_auto = (
        payload.language_auto.strip()
        if payload.language_auto is not None
        else row.language_auto
    )
    new_en = (
        payload.language_en.strip()
        if payload.language_en is not None
        else row.language_en
    )
    new_bn = (
        payload.language_bn.strip()
        if payload.language_bn is not None
        else row.language_bn
    )

    valid, val_errors = validate_prompt_fields(
        style_key=row.style_key,
        title=new_title,
        tone_instruction=new_tone,
        language_auto=new_auto,
        language_en=new_en,
        language_bn=new_bn,
    )
    if not valid:
        raise HTTPException(status_code=422, detail=" ".join(val_errors))

    row.title = new_title
    if payload.description is not None:
        row.description = payload.description.strip() or None
    row.tone_instruction = new_tone
    row.language_auto = new_auto
    row.language_en = new_en
    row.language_bn = new_bn
    if payload.change_note is not None:
        row.change_note = payload.change_note.strip() or None
    row.validation_passed = True
    row.test_passed = False
    row.last_tested_at = None

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.draft_updated",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={"style_key": row.style_key, "version": row.version},
    )
    db.commit()
    db.refresh(row)
    return _serialize_prompt_version(row)


@router.post("/prompts/versions/{version_id}/validate", response_model=PromptValidateResponse)
def validate_prompt_version(
    version_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.get(PromptVersionRecord, version_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")

    valid, val_errors = validate_prompt_fields(
        style_key=row.style_key,
        title=row.title,
        tone_instruction=row.tone_instruction,
        language_auto=row.language_auto,
        language_en=row.language_en,
        language_bn=row.language_bn,
    )
    row.validation_passed = valid
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.validated",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={"validation_passed": valid, "errors": val_errors},
    )
    db.commit()
    return PromptValidateResponse(
        version_id=row.id,
        validation_passed=valid,
        errors=val_errors,
    )


@router.post("/prompts/versions/{version_id}/preview", response_model=PromptPreviewResponse)
def preview_prompt_version(
    version_id: str,
    payload: PromptPreviewRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.get(PromptVersionRecord, version_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")

    assembled = build_prompt_preview(
        row,
        preferred_language=payload.preferred_language,
        sample_sales_context=payload.sample_sales_context,
        has_image=payload.has_image,
    )
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.previewed",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={"preferred_language": payload.preferred_language},
    )
    db.commit()
    return PromptPreviewResponse(
        version_id=row.id,
        preferred_language=payload.preferred_language,
        assembled_system_instruction=assembled,
    )


@router.post("/prompts/versions/{version_id}/test", response_model=PromptTestResponse)
def test_prompt_version(
    version_id: str,
    payload: PromptTestRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.scalar(
        select(PromptVersionRecord)
        .where(PromptVersionRecord.id == version_id)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")

    offline_passed, checks = run_offline_prompt_tests(row)
    live_executed = False
    live_reply: str | None = None
    overall_passed = offline_passed

    if offline_passed and payload.run_live_test:
        try:
            live_res = run_optional_live_prompt_test(db, row)
            live_executed = True
            live_reply = live_res["sample_reply"]
            checks.append(
                {
                    "name": "live_gemini_smoke_test",
                    "passed": live_res["passed"],
                    "detail": "Live Gemini test returned a validated JSON reply.",
                }
            )
            overall_passed = overall_passed and bool(live_res["passed"])
        except PromptLifecycleError as err:
            raise HTTPException(status_code=err.status_code, detail=err.detail) from err

    row.validation_passed = checks[0]["passed"]
    row.test_passed = overall_passed
    row.last_tested_at = datetime.now(timezone.utc) if overall_passed else None

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.tested",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={
            "test_passed": overall_passed,
            "live_test_executed": live_executed,
        },
    )
    db.commit()
    return PromptTestResponse(
        version_id=row.id,
        test_passed=overall_passed,
        checks=[PromptTestCheck(**c) for c in checks],
        live_test_executed=live_executed,
        live_sample_reply=live_reply,
    )


@router.post("/prompts/versions/{version_id}/approve", response_model=PromptVersionItem)
def approve_prompt_version(
    version_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    row = db.scalar(
        select(PromptVersionRecord)
        .where(PromptVersionRecord.id == version_id)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(status_code=404, detail="Prompt version not found")
    if row.status != "draft":
        raise HTTPException(
            status_code=409,
            detail=f"Only draft versions can be approved (current status: {row.status}).",
        )
    if not row.validation_passed or not row.test_passed:
        raise HTTPException(
            status_code=409,
            detail="Prompt version must pass validation and offline tests before approval.",
        )

    now = datetime.now(timezone.utc)
    row.status = "approved"
    row.approved_by = current_admin.id
    row.approved_at = now
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="prompt.approved",
        entity_type="prompt_version",
        entity_id=row.id,
        metadata={"style_key": row.style_key, "version": row.version},
    )
    db.commit()
    db.refresh(row)
    return _serialize_prompt_version(row)


@router.post("/prompts/versions/{version_id}/publish", response_model=PromptVersionItem)
def publish_prompt_version_endpoint(
    version_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        target, previous_version_id = publish_prompt_version(
            db,
            version_id=version_id,
            actor_user_id=current_admin.id,
        )
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="prompt.published",
            entity_type="prompt_version",
            entity_id=target.id,
            metadata={
                "style_key": target.style_key,
                "version": target.version,
                "previous_version_id": previous_version_id,
            },
        )
        db.commit()
    except PromptLifecycleError as err:
        db.rollback()
        raise HTTPException(status_code=err.status_code, detail=err.detail) from err
    except IntegrityError as err:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Concurrent prompt publish conflict. Please retry.",
        ) from err
    db.refresh(target)
    return _serialize_prompt_version(target)


@router.post("/prompts/versions/{version_id}/rollback", response_model=PromptVersionItem)
def rollback_prompt_version_endpoint(
    version_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    try:
        target, previous_version_id = rollback_prompt_version(
            db,
            version_id=version_id,
            actor_user_id=current_admin.id,
        )
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="prompt.rolled_back",
            entity_type="prompt_version",
            entity_id=target.id,
            metadata={
                "style_key": target.style_key,
                "version": target.version,
                "previous_version_id": previous_version_id,
            },
        )
        db.commit()
    except PromptLifecycleError as err:
        db.rollback()
        raise HTTPException(status_code=err.status_code, detail=err.detail) from err
    except IntegrityError as err:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="Concurrent prompt rollback conflict. Please retry.",
        ) from err
    db.refresh(target)
    return _serialize_prompt_version(target)


# ---------------------------------------------------------------------------
# Admin User Management (ISS-07 Phase 1)
# ---------------------------------------------------------------------------

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class AdminUserListItem(BaseModel):
    id: str
    email: str
    full_name: str
    role: Literal["admin", "operator"]
    is_active: bool
    must_change_password: bool
    created_at: datetime
    last_login_at: datetime | None = None
    active_session_count: int = 0


class AdminUserCreateRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    full_name: str = Field(min_length=1, max_length=255)
    role: Literal["admin", "operator"] = "operator"
    temporary_password: str = Field(min_length=10, max_length=128)


class AdminUserUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    role: Literal["admin", "operator"] | None = None
    is_active: bool | None = None


class AdminPasswordResetRequest(BaseModel):
    temporary_password: str = Field(min_length=10, max_length=128)


class AdminChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)


class AdminSessionRevokeResponse(BaseModel):
    user_id: str
    revoked_sessions: int


def _normalize_admin_email(raw_email: str) -> str:
    email = raw_email.strip().lower()
    if not email or len(email) > 255 or not _EMAIL_RE.match(email):
        raise HTTPException(status_code=422, detail="Invalid email address format.")
    return email


def _acquire_admin_user_lock(db: Session) -> None:
    bind = db.get_bind()
    if bind is None:
        return
    if bind.dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(hashtext('admin_user_mutation_lock'))"))
    elif bind.dialect.name == "sqlite" and not db.in_transaction():
        db.execute(text("BEGIN IMMEDIATE"))


def _revoke_user_sessions(
    db: Session,
    *,
    user_id: str,
    now: datetime,
    exclude_session_id: str | None = None,
) -> int:
    stmt = (
        update(AdminSession)
        .where(
            AdminSession.user_id == user_id,
            AdminSession.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    if exclude_session_id is not None:
        stmt = stmt.where(AdminSession.id != exclude_session_id)
    result = db.execute(stmt)
    return int(result.rowcount or 0)


def _serialize_admin_user_item(db: Session, user: AdminUser) -> AdminUserListItem:
    now = datetime.now(timezone.utc)
    active_sessions = int(
        db.scalar(
            select(func.count(AdminSession.id)).where(
                AdminSession.user_id == user.id,
                AdminSession.revoked_at.is_(None),
                AdminSession.expires_at > now,
            )
        )
        or 0
    )
    role: Literal["admin", "operator"] = "admin" if user.role == "admin" else "operator"
    return AdminUserListItem(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        role=role,
        is_active=user.is_active,
        must_change_password=user.must_change_password,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
        active_session_count=active_sessions,
    )


@router.post("/auth/change-password", response_model=AdminUserResponse)
def change_own_password(
    payload: AdminChangePasswordRequest,
    _: None = Depends(require_origin_check),
    session_record: AdminSession = Depends(get_current_admin_session),
    db: Session = Depends(get_db),
):
    user = session_record.user
    if not verify_password(user.password_hash, payload.current_password):
        raise HTTPException(status_code=401, detail="Current password is incorrect.")
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=422,
            detail="New password must differ from current password.",
        )

    now = datetime.now(timezone.utc)
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    revoked_other = _revoke_user_sessions(
        db,
        user_id=user.id,
        now=now,
        exclude_session_id=session_record.id,
    )
    record_audit_event(
        db,
        actor_user_id=user.id,
        action="auth.password_changed",
        entity_type="admin_user",
        entity_id=user.id,
        metadata={"revoked_other_sessions": revoked_other},
    )
    db.commit()
    db.refresh(user)
    return _serialize_user(user)


@router.get("/users", response_model=list[AdminUserListItem])
def list_admin_users(
    _: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    users = list(
        db.scalars(select(AdminUser).order_by(AdminUser.created_at.asc())).all()
    )
    return [_serialize_admin_user_item(db, u) for u in users]


@router.post("/users", response_model=AdminUserListItem, status_code=201)
def create_admin_user(
    payload: AdminUserCreateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    email = _normalize_admin_email(payload.email)
    full_name = payload.full_name.strip()
    if not full_name:
        raise HTTPException(status_code=422, detail="Full name must not be empty.")

    existing = db.scalar(select(AdminUser).where(AdminUser.email == email))
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    now = datetime.now(timezone.utc)
    user = AdminUser(
        id=uuid.uuid4().hex,
        email=email,
        password_hash=hash_password(payload.temporary_password),
        full_name=full_name,
        role=payload.role,
        is_active=True,
        must_change_password=True,
        created_at=now,
    )
    db.add(user)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="user.created",
        entity_type="admin_user",
        entity_id=user.id,
        metadata={"role": user.role, "must_change_password": True},
    )
    try:
        db.commit()
    except IntegrityError as err:
        db.rollback()
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        ) from err
    db.refresh(user)
    return _serialize_admin_user_item(db, user)


@router.patch("/users/{user_id}", response_model=AdminUserListItem)
def update_admin_user(
    user_id: str,
    payload: AdminUserUpdateRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    _acquire_admin_user_lock(db)
    target = db.scalar(
        select(AdminUser).where(AdminUser.id == user_id).with_for_update()
    )
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    if target.id == current_admin.id:
        if payload.is_active is False:
            raise HTTPException(
                status_code=409,
                detail="You cannot deactivate your own account.",
            )
        if payload.role is not None and payload.role != "admin":
            raise HTTPException(
                status_code=409,
                detail="You cannot demote your own admin role.",
            )

    will_lose_active_admin = (
        target.role == "admin"
        and target.is_active
        and (
            (payload.is_active is False)
            or (payload.role is not None and payload.role != "admin")
        )
    )
    if will_lose_active_admin:
        active_admins = list(
            db.scalars(
                select(AdminUser)
                .where(AdminUser.role == "admin", AdminUser.is_active.is_(True))
                .with_for_update()
            ).all()
        )
        if len(active_admins) <= 1:
            raise HTTPException(
                status_code=409,
                detail="Cannot deactivate or demote the last active admin.",
            )

    now = datetime.now(timezone.utc)
    changes: dict[str, Any] = {}
    revoke_sessions = False

    if payload.full_name is not None:
        cleaned_name = payload.full_name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=422, detail="Full name must not be empty.")
        if cleaned_name != target.full_name:
            target.full_name = cleaned_name
            changes["full_name"] = cleaned_name

    if payload.role is not None and payload.role != target.role:
        changes["previous_role"] = target.role
        changes["role"] = payload.role
        target.role = payload.role
        revoke_sessions = True
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="user.role_changed",
            entity_type="admin_user",
            entity_id=target.id,
            metadata={"previous_role": changes["previous_role"], "role": payload.role},
        )

    if payload.is_active is not None and payload.is_active != target.is_active:
        target.is_active = payload.is_active
        changes["is_active"] = payload.is_active
        if not payload.is_active:
            revoke_sessions = True
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="user.deactivated" if not payload.is_active else "user.activated",
            entity_type="admin_user",
            entity_id=target.id,
            metadata={"is_active": payload.is_active},
        )

    revoked_count = 0
    if revoke_sessions:
        revoked_count = _revoke_user_sessions(db, user_id=target.id, now=now)

    if "full_name" in changes:
        record_audit_event(
            db,
            actor_user_id=current_admin.id,
            action="user.updated",
            entity_type="admin_user",
            entity_id=target.id,
            metadata={"full_name": changes["full_name"], "revoked_sessions": revoked_count},
        )

    db.commit()
    db.refresh(target)
    return _serialize_admin_user_item(db, target)


@router.post("/users/{user_id}/reset-password", response_model=AdminUserListItem)
def reset_admin_user_password(
    user_id: str,
    payload: AdminPasswordResetRequest,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.scalar(
        select(AdminUser).where(AdminUser.id == user_id).with_for_update()
    )
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    now = datetime.now(timezone.utc)
    target.password_hash = hash_password(payload.temporary_password)
    target.must_change_password = True
    revoked_count = _revoke_user_sessions(db, user_id=target.id, now=now)

    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="user.password_reset",
        entity_type="admin_user",
        entity_id=target.id,
        metadata={
            "must_change_password": True,
            "revoked_sessions": revoked_count,
        },
    )
    db.commit()
    db.refresh(target)
    return _serialize_admin_user_item(db, target)


@router.post("/users/{user_id}/revoke-sessions", response_model=AdminSessionRevokeResponse)
def revoke_admin_user_sessions(
    user_id: str,
    _: None = Depends(require_origin_check),
    current_admin: AdminUser = Depends(require_admin),
    db: Session = Depends(get_db),
):
    target = db.get(AdminUser, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found")

    now = datetime.now(timezone.utc)
    revoked_count = _revoke_user_sessions(db, user_id=target.id, now=now)
    record_audit_event(
        db,
        actor_user_id=current_admin.id,
        action="user.sessions_revoked",
        entity_type="admin_user",
        entity_id=target.id,
        metadata={"revoked_sessions": revoked_count},
    )
    db.commit()
    return AdminSessionRevokeResponse(user_id=target.id, revoked_sessions=revoked_count)

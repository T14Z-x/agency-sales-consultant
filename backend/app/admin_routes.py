from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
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
    HandoffRequest as HandoffRequestRecord,
    KnowledgeDocument as KnowledgeDocumentRecord,
    Lead as LeadRecord,
    LeadNote as LeadNoteRecord,
    Message as MessageRecord,
    MessageAttachment as MessageAttachmentRecord,
    ProfileFact as ProfileFactRecord,
    ServiceCatalog as ServiceCatalogRecord,
)
from app.sales_intelligence import recompute_lead_intelligence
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

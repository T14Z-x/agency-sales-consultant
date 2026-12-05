from contextlib import asynccontextmanager
import inspect
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from time import perf_counter
from typing import Literal

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, InterfaceError, OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.admin_auth import allowed_origins_list
from app.admin_routes import router as admin_router
from app.ai_credentials_crypto import validate_optional_encryption_key
from app.config import settings, validate_production_settings
from app.logging_config import configure_logging
from app.request_id_middleware import RequestIDMiddleware
from app.database import database_is_available, get_db, isolated_session
from app.llm_adapter import (
    EXTRACT_HTTP_RETRY_ATTEMPTS,
    EXTRACT_MAX_TIMEOUT_SECONDS,
    ImageInput,
    MAX_REPLY_ATTEMPTS,
    ModelConfigurationError,
    ModelProviderError,
    ProviderUsageTracker,
    REPLY_HTTP_RETRY_ATTEMPTS,
    RepeatedReplyError,
    extract_profile_facts,
    generate_reply,
    generate_reply_with_image,
)
from app.prompts_manager import resolve_active_prompt
from app.rate_limit import enforce_rate_limit, get_client_ip
from app.usage_controls import (
    AISpendingLimitError,
    AISpendingPausedError,
    AIUsageControlError,
    verify_ai_available,
)
from app.sales_intelligence import (
    ExtractedField,
    ExtractedProfileUpdate,
    build_sales_context_prompt,
    create_or_update_handoff,
    detect_handoff_reason,
    recompute_lead_intelligence,
    retrieve_approved_knowledge,
    upsert_lead_and_merge_facts,
)
from app.models import (
    ConsentRecord as ConsentRecordModel,
    Conversation as ConversationRecord,
    Lead as LeadRecord,
    Message as MessageRecord,
    MessageAttachment as MessageAttachmentRecord,
    PrivacyRequest as PrivacyRequestModel,
    VisitorSession as VisitorSessionRecord,
)
from app.retention import (
    AIConsentWithdrawnError,
    conversation_has_active_sales_record,
    delete_conversation_and_related,
    is_ai_processing_consent_withdrawn,
    process_storage_deletion_jobs,
)
from app.schemas import (
    AttachmentSummary,
    AttachmentUploadResponse,
    ConsentRecordResponse,
    ConsentUpdateRequest,
    Conversation,
    ConversationCreateRequest,
    HandoffCreateRequest,
    HandoffCreateResponse,
    Message,
    MessageCreateRequest,
    MessageResponse,
    PrivacyRequestCreate,
    PrivacyRequestResponse,
    ProcessingStep,
)
from app.storage import (
    StorageError,
    delete_image,
    detect_image_mime_type,
    get_storage_backend,
    read_image_bytes,
    sanitize_filename,
    save_image,
)
from app.url_audit import (
    AUDIT_TIMEOUT_SECONDS,
    MAX_REDIRECTS,
    audit_website_url,
    extract_first_url,
    format_audit_for_sales_context,
)
from app.visitor_auth import (
    get_or_create_visitor_session,
    require_owned_conversation,
    require_visitor_origin_check,
    require_visitor_session,
    revoke_visitor_session,
    rotate_visitor_session,
)

configure_logging(settings)

logger = logging.getLogger(__name__)
MAX_CONTEXT_MESSAGES = 12
UPLOAD_CHUNK_SIZE = 64 * 1024
MIN_MESSAGE_LEASE_SECONDS = 30
MAX_MESSAGE_LEASE_SECONDS = 600
IN_PROGRESS_RETRY_AFTER_SECONDS = 3
PROCESSING_OVERHEAD_SECONDS = 30
REPLY_BACKOFF_BUFFER_SECONDS = 2
EXTRACT_BACKOFF_BUFFER_SECONDS = 1


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _worst_case_processing_seconds(llm_timeout_seconds: int | None = None) -> int:
    """Compute the full worst-case synchronous turn duration across all stages.

    Includes profile extraction (with HTTP retries + backoff), live URL audit
    (including redirect hops), reply/vision generation (outer repeat-repair
    attempts x inner HTTP retries + backoff), and local processing overhead.
    """
    timeout = (
        settings.llm_timeout_seconds
        if llm_timeout_seconds is None
        else llm_timeout_seconds
    )
    extract_timeout = min(timeout, EXTRACT_MAX_TIMEOUT_SECONDS)
    extract_max = (
        EXTRACT_HTTP_RETRY_ATTEMPTS * extract_timeout + EXTRACT_BACKOFF_BUFFER_SECONDS
    )
    url_audit_max = int((MAX_REDIRECTS + 1) * AUDIT_TIMEOUT_SECONDS)
    reply_max = MAX_REPLY_ATTEMPTS * (
        REPLY_HTTP_RETRY_ATTEMPTS * timeout + REPLY_BACKOFF_BUFFER_SECONDS
    )
    return extract_max + url_audit_max + reply_max + PROCESSING_OVERHEAD_SECONDS


def _effective_message_lease_seconds() -> int:
    """Return a bounded lease guaranteed to exceed the worst-case request duration.

    Never silently caps below ``_worst_case_processing_seconds()``. With
    ``llm_timeout_seconds`` validated to [5, 120], the worst-case duration is
    at most 565s (strictly within the 600s upper bound).
    """
    configured = max(
        MIN_MESSAGE_LEASE_SECONDS,
        min(MAX_MESSAGE_LEASE_SECONDS, settings.message_processing_lease_seconds),
    )
    required_floor = _worst_case_processing_seconds()
    if required_floor > MAX_MESSAGE_LEASE_SECONDS:
        return required_floor
    return max(configured, required_floor)


def _find_existing_reply(
    db: Session,
    *,
    conversation_id: str,
    user_message: MessageRecord,
) -> MessageRecord | None:
    linked_reply = db.scalar(
        select(MessageRecord).where(
            MessageRecord.reply_to_message_id == user_message.id,
            MessageRecord.role == "assistant",
        )
    )
    if linked_reply is not None:
        return linked_reply
    # Historical fallback for pre-migration-017 rows where reply_to_message_id is NULL.
    return db.scalar(
        select(MessageRecord).where(
            MessageRecord.conversation_id == conversation_id,
            MessageRecord.sequence_no == user_message.sequence_no + 1,
            MessageRecord.role == "assistant",
            MessageRecord.reply_to_message_id.is_(None),
        )
    )


def _renew_message_lease(
    db: Session,
    *,
    message_id: str,
    lease_token: str,
) -> bool:
    """Extend the processing lease only if this worker still owns the fencing token."""
    new_expiry = datetime.now(timezone.utc) + timedelta(
        seconds=_effective_message_lease_seconds()
    )
    with isolated_session(db) as lease_db:
        result = lease_db.execute(
            update(MessageRecord)
            .where(
                MessageRecord.id == message_id,
                MessageRecord.processing_status == "in_progress",
                MessageRecord.processing_lease_token == lease_token,
            )
            .values(processing_lease_expires_at=new_expiry)
            .execution_options(synchronize_session=False)
        )
        lease_db.commit()
        return int(result.rowcount or 0) == 1


def _release_message_lease_failed(
    db: Session,
    *,
    message_id: str,
    lease_token: str,
) -> bool:
    """Mark a turn failed and clear its lease only if lease_token still matches."""
    with isolated_session(db) as lease_db:
        result = lease_db.execute(
            update(MessageRecord)
            .where(
                MessageRecord.id == message_id,
                MessageRecord.processing_status == "in_progress",
                MessageRecord.processing_lease_token == lease_token,
            )
            .values(
                processing_status="failed",
                processing_lease_expires_at=None,
                processing_lease_token=None,
            )
            .execution_options(synchronize_session=False)
        )
        lease_db.commit()
        return int(result.rowcount or 0) == 1


def _require_active_lease(
    db: Session,
    *,
    message_id: str,
    lease_token: str,
    trace: list[ProcessingStep],
) -> None:
    if not _renew_message_lease(db, message_id=message_id, lease_token=lease_token):
        raise HTTPException(
            status_code=409,
            detail={
                **_trace_error(
                    "This message is already being handled by a newer processing attempt.",
                    trace,
                ),
                "code": "message_superseded",
            },
        )

CORS_ALLOWED_METHODS = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
CORS_ALLOWED_HEADERS = ["Content-Type", "Accept", "X-Request-ID"]
CORS_EXPOSE_HEADERS = ["Retry-After", "X-Request-ID"]
_DOCS_PATHS = frozenset({"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"})


class _RequestIDFastAPI(FastAPI):
    """FastAPI subclass wrapping the full middleware stack (outside ServerErrorMiddleware)."""

    def build_middleware_stack(self):
        return RequestIDMiddleware(super().build_middleware_stack())


def _is_production_env() -> bool:
    return (settings.app_env or "").strip().lower() == "production"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging(settings)
    validate_production_settings(settings)
    validate_optional_encryption_key(settings.ai_credentials_encryption_key)
    get_storage_backend(settings)
    logger.info(
        "Application startup validated",
        extra={
            "event": "app_startup",
            "environment": settings.app_env,
            "provider": settings.llm_provider,
        },
    )
    yield


app = _RequestIDFastAPI(
    title="AI Sales Consultant API",
    version="0.1.0",
    description="Minimal API foundation for the consultative sales workflow.",
    docs_url=None if _is_production_env() else "/docs",
    redoc_url=None if _is_production_env() else "/redoc",
    openapi_url=None if _is_production_env() else "/openapi.json",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins_list(),
    allow_credentials=True,
    allow_methods=CORS_ALLOWED_METHODS,
    allow_headers=CORS_ALLOWED_HEADERS,
    expose_headers=CORS_EXPOSE_HEADERS,
)


@app.middleware("http")
async def apply_security_headers(request: Request, call_next):
    is_prod = _is_production_env()
    if is_prod and request.url.path in _DOCS_PATHS:
        response: Response = JSONResponse(status_code=404, content={"detail": "Not Found"})
    else:
        response = await call_next(request)

    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["X-Frame-Options"] = "DENY"

    if request.url.path.startswith("/api/admin") or request.url.path.startswith("/api/conversations"):
        response.headers.setdefault("Cache-Control", "no-store")

    if is_prod and request.url.scheme == "https":
        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=31536000; includeSubDomains",
        )
    return response


app.include_router(admin_router)


@app.exception_handler(OperationalError)
@app.exception_handler(InterfaceError)
def handle_database_unavailable(request: Request, exc: SQLAlchemyError):
    logger.error(
        "Database unavailable during %s %s (%s)",
        request.method,
        request.url.path,
        type(exc).__name__,
        extra={
            "event": "database_unavailable",
            "http_method": request.method,
            "http_path": request.url.path,
            "error_type": type(exc).__name__,
        },
    )
    return JSONResponse(
        status_code=503,
        content={
            "detail": "Service temporarily unavailable. Please try again shortly."
        },
    )


@app.get("/health")
def get_health_status():
    return {
        "status": "ok",
        "app": settings.app_name,
        "environment": settings.app_env,
        "provider": settings.llm_provider,
        "database_connected": database_is_available(),
    }


@app.get("/ready")
def get_readiness_status():
    if not database_is_available():
        return JSONResponse(
            status_code=503,
            content={
                "status": "not_ready",
                "database_connected": False,
                "detail": "Database is unavailable.",
            },
        )
    return {
        "status": "ready",
        "database_connected": True,
    }


def _record_processing_step(
    trace: list[ProcessingStep],
    step_id: str,
    label: str,
    status: Literal["completed", "failed", "replayed"] = "completed",
    started_at: float | None = None,
) -> None:
    duration_ms = (
        round((perf_counter() - started_at) * 1000, 1)
        if started_at is not None
        else None
    )
    trace.append(
        ProcessingStep(
            id=step_id,
            label=label,
            status=status,
            duration_ms=duration_ms,
        )
    )


def _trace_error(message: str, trace: list[ProcessingStep]) -> dict:
    return {
        "message": message,
        "processing_trace": [step.model_dump() for step in trace],
    }


def _attachment_url(conversation_id: str, attachment_id: str) -> str:
    return f"/api/conversations/{conversation_id}/attachments/{attachment_id}"


def _serialize_attachment(
    attachment: MessageAttachmentRecord | None,
) -> AttachmentSummary | None:
    if attachment is None:
        return None
    return AttachmentSummary(
        id=attachment.id,
        mime_type=attachment.mime_type,
        original_filename=attachment.original_filename,
        size_bytes=attachment.size_bytes,
        url=_attachment_url(attachment.conversation_id, attachment.id),
    )


def _serialize_message(message: MessageRecord) -> Message:
    return Message(
        id=message.id,
        role=message.role,
        content=message.content,
        created_at=message.created_at,
        attachment=_serialize_attachment(message.attachment),
    )


def _serialize_conversation(conversation: ConversationRecord) -> Conversation:
    return Conversation(
        id=conversation.id,
        title=conversation.title,
        status=conversation.status,
        preferred_language=conversation.preferred_language,
        created_at=conversation.created_at,
        messages=[_serialize_message(message) for message in conversation.messages],
    )


def _build_context_history(
    history: list[MessageRecord],
    current_user_message_id: str,
) -> list[tuple[str, str]]:
    context: list[tuple[str, str]] = []
    for message in history:
        content = message.content
        if (
            message.id != current_user_message_id
            and message.attachment is not None
            and message.attachment.visual_summary
        ):
            content = (
                f"{content}\n"
                f"[Attached image summary: {message.attachment.visual_summary}]"
            )
        context.append((message.role, content))
    return context


@app.post("/api/visitor/session/revoke")
def revoke_current_visitor_session(
    request: Request,
    response: Response,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    enforce_rate_limit(
        db,
        endpoint="visitor_session_revoke",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_session_auth_limit,
        window_seconds=settings.rl_session_auth_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="visitor_session_revoke",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_session_auth_limit,
        window_seconds=settings.rl_session_auth_window_seconds,
    )
    revoke_visitor_session(db, visitor_session, response)
    db.commit()
    return {"status": "revoked"}


@app.post("/api/visitor/session/rotate")
def rotate_current_visitor_session(
    request: Request,
    response: Response,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    enforce_rate_limit(
        db,
        endpoint="visitor_session_rotate",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_session_auth_limit,
        window_seconds=settings.rl_session_auth_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="visitor_session_rotate",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_session_auth_limit,
        window_seconds=settings.rl_session_auth_window_seconds,
    )
    rotate_visitor_session(db, response, visitor_session)
    db.commit()
    return {"status": "rotated"}


@app.post("/api/conversations", response_model=Conversation)
def create_conversation(
    request: Request,
    payload: ConversationCreateRequest,
    response: Response,
    _: None = Depends(require_visitor_origin_check),
    db: Session = Depends(get_db),
):
    enforce_rate_limit(
        db,
        endpoint="conversations_create",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_conv_create_ip_limit,
        window_seconds=settings.rl_conv_create_window_seconds,
    )
    visitor_session = get_or_create_visitor_session(request, response, db)
    conversation = ConversationRecord(
        id=uuid.uuid4().hex,
        visitor_session_id=visitor_session.id,
        title=payload.title,
        status="active",
        preferred_language=payload.preferred_language,
        created_at=datetime.now(timezone.utc),
    )

    if payload.initial_message:
        conversation.messages.append(
            MessageRecord(
                id=uuid.uuid4().hex,
                sequence_no=1,
                role="user",
                content=payload.initial_message,
            )
        )

    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return _serialize_conversation(conversation)


@app.get("/api/conversations/{conversation_id}", response_model=Conversation)
def get_conversation(
    conversation_id: str,
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    statement = (
        select(ConversationRecord)
        .options(
            selectinload(ConversationRecord.messages).selectinload(
                MessageRecord.attachment
            )
        )
        .where(ConversationRecord.id == conversation_id)
    )
    conversation = db.execute(statement).scalar_one_or_none()
    if (
        conversation is None
        or conversation.visitor_session_id is None
        or conversation.visitor_session_id != visitor_session.id
    ):
        raise HTTPException(status_code=404, detail="Conversation not found")
    return _serialize_conversation(conversation)


@app.post(
    "/api/conversations/{conversation_id}/attachments",
    response_model=AttachmentUploadResponse,
    status_code=201,
)
async def upload_attachment(
    request: Request,
    conversation_id: str,
    file: UploadFile = File(...),
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    require_owned_conversation(conversation_id, visitor_session, db)
    enforce_rate_limit(
        db,
        endpoint="attachments_upload",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_attachment_session_limit,
        window_seconds=settings.rl_attachment_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="attachments_upload",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_attachment_ip_limit,
        window_seconds=settings.rl_attachment_window_seconds,
    )

    chunks: list[bytes] = []
    total_bytes = 0
    while True:
        chunk = await file.read(UPLOAD_CHUNK_SIZE)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > settings.max_upload_bytes:
            raise HTTPException(
                status_code=413,
                detail="Image exceeds the 5 MB upload limit.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")

    data = b"".join(chunks)
    detected_mime = detect_image_mime_type(data)
    if detected_mime is None:
        raise HTTPException(
            status_code=415,
            detail="Only PNG, JPEG, and WebP images are supported.",
        )

    attachment_id = uuid.uuid4().hex
    try:
        storage_key, sha256_hex = save_image(
            conversation_id=conversation_id,
            attachment_id=attachment_id,
            data=data,
            mime_type=detected_mime,
        )
    except StorageError as error:
        logger.error(
            "Failed to store uploaded image (%s)",
            type(error).__name__,
            extra={
                "event": "attachment_storage_failed",
                "conversation_id": conversation_id,
                "attachment_id": attachment_id,
                "error_type": type(error).__name__,
            },
        )
        raise HTTPException(
            status_code=500,
            detail="Could not store the uploaded image.",
        ) from error

    original_filename = sanitize_filename(file.filename)
    created_at = datetime.now(timezone.utc)
    attachment = MessageAttachmentRecord(
        id=attachment_id,
        conversation_id=conversation_id,
        message_id=None,
        storage_key=storage_key,
        original_filename=original_filename,
        mime_type=detected_mime,
        size_bytes=total_bytes,
        sha256=sha256_hex,
        created_at=created_at,
    )

    # Pre-commit failure (add/flush): no commit has been attempted, so best-effort
    # cleanup of the newly stored file is safe.
    try:
        db.add(attachment)
        db.flush()
    except Exception:
        try:
            db.rollback()
        except Exception as rollback_error:
            logger.warning(
                "Failed to roll back session after attachment flush failure (%s)",
                type(rollback_error).__name__,
                extra={
                    "event": "attachment_flush_rollback_failed",
                    "conversation_id": conversation_id,
                    "attachment_id": attachment_id,
                    "error_type": type(rollback_error).__name__,
                },
            )
        try:
            delete_image(storage_key)
        except Exception as cleanup_error:
            logger.warning(
                "Failed to clean up newly stored attachment after DB flush failure (%s)",
                type(cleanup_error).__name__,
                extra={
                    "event": "attachment_orphan_cleanup_failed",
                    "conversation_id": conversation_id,
                    "attachment_id": attachment_id,
                    "error_type": type(cleanup_error).__name__,
                },
            )
        raise

    # Commit failure: outcome may be ambiguous (e.g. connection dropped after
    # server-side commit), so retain the file rather than risking data loss.
    try:
        db.commit()
    except Exception as commit_error:
        try:
            db.rollback()
        except Exception as rollback_error:
            logger.warning(
                "Failed to roll back session after attachment commit failure (%s)",
                type(rollback_error).__name__,
                extra={
                    "event": "attachment_commit_rollback_failed",
                    "conversation_id": conversation_id,
                    "attachment_id": attachment_id,
                    "error_type": type(rollback_error).__name__,
                },
            )
        logger.warning(
            "Retaining uploaded attachment file because DB commit outcome is uncertain (%s)",
            type(commit_error).__name__,
            extra={
                "event": "attachment_commit_uncertain_file_retained",
                "conversation_id": conversation_id,
                "attachment_id": attachment_id,
                "error_type": type(commit_error).__name__,
            },
        )
        raise

    return AttachmentUploadResponse(
        id=attachment_id,
        conversation_id=conversation_id,
        mime_type=detected_mime,
        original_filename=original_filename,
        size_bytes=total_bytes,
        url=_attachment_url(conversation_id, attachment_id),
        created_at=created_at,
    )


@app.get("/api/conversations/{conversation_id}/attachments/{attachment_id}")
def get_attachment(
    conversation_id: str,
    attachment_id: str,
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    require_owned_conversation(conversation_id, visitor_session, db)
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
        raise HTTPException(status_code=404, detail="Attachment file not found") from error

    return Response(
        content=data,
        media_type=attachment.mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
        },
    )


@app.post(
    "/api/conversations/{conversation_id}/messages",
    response_model=MessageResponse,
)
def send_message(
    request: Request,
    conversation_id: str,
    payload: MessageCreateRequest,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    trace: list[ProcessingStep] = []
    _record_processing_step(
        trace,
        "request_validated",
        "FastAPI validated the incoming message.",
    )
    step_started = perf_counter()
    # Check ownership without locking first so 404 still precedes 429 rate limiting,
    # then end the read-only transaction before isolated rate-limit commits.
    require_owned_conversation(
        conversation_id,
        visitor_session,
        db,
        for_update=False,
    )
    db.rollback()
    enforce_rate_limit(
        db,
        endpoint="messages_send",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_message_session_limit,
        window_seconds=settings.rl_message_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="messages_send",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_message_ip_limit,
        window_seconds=settings.rl_message_window_seconds,
    )
    # Step B: Claim the turn under a short conversation row lock (released before AI/HTTP).
    conversation = require_owned_conversation(
        conversation_id,
        visitor_session,
        db,
        for_update=True,
    )
    _record_processing_step(
        trace,
        "conversation_loaded",
        "FastAPI loaded the conversation from PostgreSQL.",
        started_at=step_started,
    )

    step_started = perf_counter()
    now = datetime.now(timezone.utc)
    lease_token = secrets.token_urlsafe(32)
    lease_expires_at = now + timedelta(seconds=_effective_message_lease_seconds())

    user_message = db.execute(
        select(MessageRecord)
        .options(selectinload(MessageRecord.attachment))
        .where(MessageRecord.id == payload.client_message_id)
    ).scalar_one_or_none()
    if user_message is not None:
        existing_attachment_id = (
            user_message.attachment.id if user_message.attachment is not None else None
        )
        if (
            user_message.role != "user"
            or user_message.conversation_id != conversation_id
            or user_message.content != payload.content
            or existing_attachment_id != payload.attachment_id
        ):
            db.rollback()
            raise HTTPException(status_code=409, detail="Duplicate client message ID")
        previous_reply = _find_existing_reply(
            db,
            conversation_id=conversation_id,
            user_message=user_message,
        )
        if previous_reply is not None:
            _record_processing_step(
                trace,
                "idempotency_replay",
                "The API reused the previously stored reply for this message ID.",
                status="replayed",
                started_at=step_started,
            )
            replayed = MessageResponse.model_validate(
                _serialize_message(previous_reply)
            ).model_copy(update={"processing_trace": trace})
            db.rollback()
            return replayed

        if (
            user_message.processing_status == "in_progress"
            and user_message.processing_lease_expires_at is not None
            and _as_utc(user_message.processing_lease_expires_at) > now
        ):
            db.rollback()
            raise HTTPException(
                status_code=409,
                detail={
                    **_trace_error(
                        "Your message is already being processed. Please wait a moment and try again.",
                        trace,
                    ),
                    "code": "message_in_progress",
                },
                headers={"Retry-After": str(IN_PROGRESS_RETRY_AFTER_SECONDS)},
            )

        # Previous attempt failed or its lease expired: reclaim safely with a fresh fencing token.
        user_message.processing_status = "in_progress"
        user_message.processing_lease_expires_at = lease_expires_at
        user_message.processing_lease_token = lease_token
        attachment = user_message.attachment
    else:
        attachment = None
        if payload.attachment_id is not None:
            attachment = db.scalar(
                select(MessageAttachmentRecord).where(
                    MessageAttachmentRecord.id == payload.attachment_id,
                    MessageAttachmentRecord.conversation_id == conversation_id,
                )
            )
            if attachment is None:
                db.rollback()
                raise HTTPException(status_code=404, detail="Attachment not found")
            if attachment.message_id is not None:
                db.rollback()
                raise HTTPException(
                    status_code=409,
                    detail="Attachment is already linked to another message",
                )

        max_sequence = db.scalar(
            select(func.max(MessageRecord.sequence_no)).where(
                MessageRecord.conversation_id == conversation_id
            )
        )
        user_message = MessageRecord(
            id=payload.client_message_id,
            conversation_id=conversation_id,
            sequence_no=(max_sequence or 0) + 1,
            role="user",
            content=payload.content,
            processing_status="in_progress",
            processing_lease_expires_at=lease_expires_at,
            processing_lease_token=lease_token,
        )
        db.add(user_message)
        db.flush()
        if attachment is not None:
            attachment.message_id = user_message.id
            db.flush()

    if payload.preferred_language is not None:
        conversation.preferred_language = payload.preferred_language
    _record_processing_step(
        trace,
        "idempotency_check",
        "No previous reply was found for this message ID; processing a new turn.",
        started_at=step_started,
    )

    step_started = perf_counter()
    history = list(
        db.scalars(
            select(MessageRecord)
            .options(selectinload(MessageRecord.attachment))
            .where(MessageRecord.conversation_id == conversation_id)
            .order_by(MessageRecord.sequence_no.desc())
            .limit(MAX_CONTEXT_MESSAGES)
        ).all()
    )
    history.reverse()
    context_messages = _build_context_history(
        history,
        current_user_message_id=user_message.id,
    )
    _record_processing_step(
        trace,
        "context_loaded",
        "PostgreSQL supplied the recent conversation context.",
        started_at=step_started,
    )

    # Capture scalar identifiers before releasing the conversation row lock.
    user_message_id = user_message.id
    preferred_language = conversation.preferred_language
    attachment_id = attachment.id if attachment is not None else None
    attachment_storage_key = attachment.storage_key if attachment is not None else None
    attachment_mime_type = attachment.mime_type if attachment is not None else None

    # Commit the claimed turn and release the conversations FOR UPDATE lock
    # before attachment disk I/O, consent/spending checks, or external HTTP/Gemini calls.
    db.commit()

    turn_finalized = False
    try:
        image_input: ImageInput | None = None
        if attachment_storage_key is not None and attachment_mime_type is not None:
            step_started = perf_counter()
            try:
                image_bytes = read_image_bytes(attachment_storage_key)
            except (FileNotFoundError, StorageError) as error:
                _record_processing_step(
                    trace,
                    "attachment_loaded",
                    "Could not load the attached image from storage.",
                    status="failed",
                    started_at=step_started,
                )
                raise HTTPException(
                    status_code=503,
                    detail=_trace_error(
                        "Your message was saved, but the attached image could not be read.",
                        trace,
                    ),
                ) from error
            image_input = ImageInput(data=image_bytes, mime_type=attachment_mime_type)
            _record_processing_step(
                trace,
                "attachment_loaded",
                "Loaded the attached image for visual analysis.",
                started_at=step_started,
            )

        step_started = perf_counter()
        if is_ai_processing_consent_withdrawn(db, conversation_id):
            _record_processing_step(
                trace,
                "reply_generated",
                "AI processing consent has been withdrawn for this conversation.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=403,
                detail={
                    **_trace_error(
                        "AI processing is currently disabled because you withdrew AI consent. Your message was saved—re-enable AI processing to continue or request a follow-up from our team.",
                        trace,
                    ),
                    "code": "ai_consent_withdrawn",
                },
            )

        try:
            verify_ai_available(
                db,
                visitor_session_id=visitor_session.id,
                conversation_id=conversation_id,
            )
        except AIConsentWithdrawnError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI processing consent has been withdrawn for this conversation.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=403,
                detail={
                    **_trace_error(
                        "AI processing is currently disabled because you withdrew AI consent. Your message was saved—re-enable AI processing to continue or request a follow-up from our team.",
                        trace,
                    ),
                    "code": "ai_consent_withdrawn",
                },
            ) from error
        except AISpendingPausedError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI responses are temporarily paused by an administrator.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily paused. Your message was saved, and you can still request a callback from our team.",
                    trace,
                ),
            ) from error
        except AISpendingLimitError as error:
            if error.scope == "conversation":
                _record_processing_step(
                    trace,
                    "reply_generated",
                    "Conversation AI spending limit prevented starting a provider request.",
                    status="failed",
                    started_at=step_started,
                )
                raise HTTPException(
                    status_code=503,
                    detail=_trace_error(
                        "This conversation has reached its automated consultation limit. Your message was saved, and you can request a callback from our team or start a new inquiry.",
                        trace,
                    ),
                ) from error
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls prevented starting a provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error
        except (AIUsageControlError, SQLAlchemyError) as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls prevented starting a provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error

        # Checkpoint 1: confirm/renew lease before extraction Gemini call.
        _require_active_lease(
            db, message_id=user_message_id, lease_token=lease_token, trace=trace
        )

        usage_tracker = ProviderUsageTracker(
            db=db,
            conversation_id=conversation_id,
            visitor_session_id=visitor_session.id,
            remaining_calls=settings.ai_max_provider_calls_per_message,
        )

        lead = None
        sales_context: str | None = None
        try:
            if "usage_tracker" in inspect.signature(extract_profile_facts).parameters:
                extracted = extract_profile_facts(
                    context_messages,
                    usage_tracker=usage_tracker,
                )
            else:
                extracted = extract_profile_facts(context_messages)
        except AIConsentWithdrawnError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI processing consent has been withdrawn for this conversation.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=403,
                detail={
                    **_trace_error(
                        "AI processing is currently disabled because you withdrew AI consent. Your message was saved—re-enable AI processing to continue or request a follow-up from our team.",
                        trace,
                    ),
                    "code": "ai_consent_withdrawn",
                },
            ) from error
        except AISpendingPausedError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI responses are temporarily paused by an administrator.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily paused. Your message was saved, and you can still request a callback from our team.",
                    trace,
                ),
            ) from error
        except AISpendingLimitError as error:
            if error.scope == "conversation":
                _record_processing_step(
                    trace,
                    "reply_generated",
                    "Conversation AI spending limit prevented starting a provider request.",
                    status="failed",
                    started_at=step_started,
                )
                raise HTTPException(
                    status_code=503,
                    detail=_trace_error(
                        "This conversation has reached its automated consultation limit. Your message was saved, and you can request a callback from our team or start a new inquiry.",
                        trace,
                    ),
                ) from error
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls prevented starting a provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error
        except AIUsageControlError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls prevented starting a provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error
        except ModelProviderError:
            extracted = ExtractedProfileUpdate()

        # Step E: Explicit transaction boundary for lead/fact/handoff persistence.
        # Acquire the conversation row lock strictly for these local DB writes so
        # concurrent distinct turns on a new conversation cannot race on leads.conversation_id.
        db.rollback()
        require_owned_conversation(
            conversation_id,
            visitor_session,
            db,
            for_update=True,
        )
        lead = upsert_lead_and_merge_facts(
            db,
            conversation_id=conversation_id,
            extracted=extracted,
            evidence_message_id=user_message_id,
            latest_user_message=payload.content,
        )
        approved_services = recompute_lead_intelligence(db, lead)
        approved_knowledge = retrieve_approved_knowledge(db, payload.content)
        active_handoff = None
        handoff_reason = detect_handoff_reason(payload.content, lead)
        if handoff_reason is not None:
            active_handoff, _ = create_or_update_handoff(
                db,
                conversation_id=conversation_id,
                lead=lead,
                reason=handoff_reason,
            )
        db.commit()

        active_handoff_id = active_handoff.id if active_handoff is not None else None
        active_handoff_suggested = bool(
            active_handoff is not None
            and not (active_handoff.contact_email or active_handoff.contact_phone)
        )

        # Checkpoint 2: confirm/renew lease after extraction and business writes.
        _require_active_lease(
            db, message_id=user_message_id, lease_token=lease_token, trace=trace
        )

        website_audit_text: str | None = None
        detected_url = extract_first_url(payload.content)
        if detected_url:
            audit_started = perf_counter()
            audit_result = audit_website_url(detected_url)
            website_audit_text = format_audit_for_sales_context(audit_result)
            _record_processing_step(
                trace,
                "url_audited",
                f"Inspected live website URL ({audit_result.status}).",
                status="completed" if audit_result.status == "ok" else "warning",
                started_at=audit_started,
            )
            # Checkpoint 3: confirm/renew lease after external URL audit HTTP call.
            _require_active_lease(
                db, message_id=user_message_id, lease_token=lease_token, trace=trace
            )

        sales_context = build_sales_context_prompt(
            lead,
            approved_services,
            approved_knowledge=approved_knowledge,
            active_handoff=active_handoff,
            website_audit_text=website_audit_text,
        )

        active_prompt = resolve_active_prompt(db)
        visual_summary: str | None = None
        renew_before_attempt = lambda: _require_active_lease(
            db, message_id=user_message_id, lease_token=lease_token, trace=trace
        )
        try:
            if image_input is not None:
                reply_sig = inspect.signature(generate_reply_with_image).parameters
                kwargs: dict = {
                    "image": image_input,
                    "preferred_language": preferred_language,
                }
                if "sales_context" in reply_sig:
                    kwargs["sales_context"] = sales_context
                if "usage_tracker" in reply_sig:
                    kwargs["usage_tracker"] = usage_tracker
                if active_prompt is not None and "prompt_override" in reply_sig:
                    kwargs["prompt_override"] = active_prompt
                if "on_attempt_start" in reply_sig:
                    kwargs["on_attempt_start"] = renew_before_attempt
                assistant_reply_text, visual_summary = generate_reply_with_image(
                    context_messages,
                    **kwargs,
                )
            else:
                reply_sig = inspect.signature(generate_reply).parameters
                kwargs = {"preferred_language": preferred_language}
                if "sales_context" in reply_sig:
                    kwargs["sales_context"] = sales_context
                if "usage_tracker" in reply_sig:
                    kwargs["usage_tracker"] = usage_tracker
                if active_prompt is not None and "prompt_override" in reply_sig:
                    kwargs["prompt_override"] = active_prompt
                if "on_attempt_start" in reply_sig:
                    kwargs["on_attempt_start"] = renew_before_attempt
                assistant_reply_text = generate_reply(
                    context_messages,
                    **kwargs,
                )
        except AIConsentWithdrawnError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI processing consent has been withdrawn for this conversation.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=403,
                detail={
                    **_trace_error(
                        "AI processing is currently disabled because you withdrew AI consent. Your message was saved—re-enable AI processing to continue or request a follow-up from our team.",
                        trace,
                    ),
                    "code": "ai_consent_withdrawn",
                },
            ) from error
        except AISpendingPausedError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI responses are temporarily paused by an administrator.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily paused. Your message was saved, and you can still request a callback from our team.",
                    trace,
                ),
            ) from error
        except AISpendingLimitError as error:
            if error.scope == "conversation":
                _record_processing_step(
                    trace,
                    "reply_generated",
                    "Conversation AI spending limit blocked the provider request.",
                    status="failed",
                    started_at=step_started,
                )
                raise HTTPException(
                    status_code=503,
                    detail=_trace_error(
                        "This conversation has reached its automated consultation limit. Your message was saved, and you can request a callback from our team or start a new inquiry.",
                        trace,
                    ),
                ) from error
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls blocked the provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error
        except AIUsageControlError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "AI usage controls blocked the provider request.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Our AI consultant is temporarily unavailable. Your message was saved, and you can request a callback from our team or try again later.",
                    trace,
                ),
            ) from error
        except ModelConfigurationError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "Gemini reply generation could not start because configuration is missing.",
                status="failed",
                started_at=step_started,
            )
            step_started = perf_counter()
            _record_processing_step(
                trace,
                "turn_persisted",
                "PostgreSQL saved the prospect message; no assistant reply was saved.",
                started_at=step_started,
            )
            logger.error(
                "Model provider configuration is missing or invalid (%s)",
                type(error).__name__,
                extra={
                    "event": "llm_configuration_error",
                    "conversation_id": conversation_id,
                    "provider": settings.llm_provider,
                    "error_type": type(error).__name__,
                },
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Your message was saved, but the AI service is not configured.",
                    trace,
                ),
            ) from error
        except RepeatedReplyError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "Gemini repeated an earlier assistant reply after a repair attempt.",
                status="failed",
                started_at=step_started,
            )
            step_started = perf_counter()
            _record_processing_step(
                trace,
                "turn_persisted",
                "PostgreSQL saved the prospect message; no assistant reply was saved.",
                started_at=step_started,
            )
            logger.warning(
                "Model provider returned a repeated assistant reply",
                extra={
                    "event": "llm_repeated_reply",
                    "conversation_id": conversation_id,
                    "provider": settings.llm_provider,
                    "error_type": type(error).__name__,
                },
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "The AI repeated an earlier reply. Your message was saved; please try again.",
                    trace,
                ),
            ) from error
        except ModelProviderError as error:
            _record_processing_step(
                trace,
                "reply_generated",
                "Gemini reply generation or response validation failed.",
                status="failed",
                started_at=step_started,
            )
            step_started = perf_counter()
            _record_processing_step(
                trace,
                "turn_persisted",
                "PostgreSQL saved the prospect message; no assistant reply was saved.",
                started_at=step_started,
            )
            logger.warning(
                "Model provider request failed: %s",
                type(error).__name__,
                extra={
                    "event": "llm_provider_error",
                    "conversation_id": conversation_id,
                    "provider": settings.llm_provider,
                    "error_type": type(error).__name__,
                },
            )
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Your message was saved, but the AI service is temporarily unavailable.",
                    trace,
                ),
            ) from error

        _record_processing_step(
            trace,
            "reply_generated",
            "Gemini generated a reply and the API validated its JSON response.",
            started_at=step_started,
        )

        # Step F: Re-acquire conversation row lock, verify fencing token, assign MAX(seq)+1, and persist atomically.
        step_started = perf_counter()
        db.rollback()
        require_owned_conversation(
            conversation_id,
            visitor_session,
            db,
            for_update=True,
        )
        locked_user_msg = db.get(MessageRecord, user_message_id)
        if (
            locked_user_msg is None
            or locked_user_msg.processing_status != "in_progress"
            or locked_user_msg.processing_lease_token != lease_token
        ):
            db.rollback()
            raise HTTPException(
                status_code=409,
                detail={
                    **_trace_error(
                        "This message was already handled by a newer processing attempt.",
                        trace,
                    ),
                    "code": "message_superseded",
                },
            )

        if attachment_id is not None and visual_summary is not None:
            locked_attachment = db.get(MessageAttachmentRecord, attachment_id)
            if locked_attachment is not None:
                locked_attachment.visual_summary = visual_summary
            locked_lead = db.scalar(
                select(LeadRecord).where(LeadRecord.conversation_id == conversation_id)
            )
            if locked_lead is not None:
                upsert_lead_and_merge_facts(
                    db,
                    conversation_id=conversation_id,
                    extracted=ExtractedProfileUpdate(
                        design_preferences=ExtractedField(
                            value=visual_summary[:500],
                            evidence_quote="Visual summary from uploaded image",
                        )
                    ),
                    evidence_message_id=user_message_id,
                )
                recompute_lead_intelligence(db, locked_lead)

        next_sequence = (
            db.scalar(
                select(func.max(MessageRecord.sequence_no)).where(
                    MessageRecord.conversation_id == conversation_id
                )
            )
            or 0
        ) + 1
        assistant_message = MessageRecord(
            id=uuid.uuid4().hex,
            conversation_id=conversation_id,
            sequence_no=next_sequence,
            role="assistant",
            content=assistant_reply_text,
            reply_to_message_id=user_message_id,
            processing_status="completed",
        )
        db.add(assistant_message)
        locked_user_msg.processing_status = "completed"
        locked_user_msg.processing_lease_expires_at = None
        locked_user_msg.processing_lease_token = None
        try:
            db.commit()
            turn_finalized = True
        except IntegrityError as error:
            db.rollback()
            _record_processing_step(
                trace,
                "turn_persisted",
                "PostgreSQL rejected the conversation turn.",
                status="failed",
                started_at=step_started,
            )
            raise HTTPException(
                status_code=409,
                detail=_trace_error("Duplicate client message ID", trace),
            ) from error
    except BaseException:
        if not turn_finalized:
            db.rollback()
            _release_message_lease_failed(
                db, message_id=user_message_id, lease_token=lease_token
            )
        raise

    _record_processing_step(
        trace,
        "turn_persisted",
        "PostgreSQL saved the prospect message and assistant reply.",
        started_at=step_started,
    )
    db.refresh(assistant_message)
    _record_processing_step(
        trace,
        "response_sent",
        "FastAPI returned the validated reply to the website chat.",
    )
    return MessageResponse.model_validate(
        _serialize_message(assistant_message)
    ).model_copy(
        update={
            "processing_trace": trace,
            "handoff_suggested": active_handoff_suggested,
            "handoff_id": active_handoff_id,
        }
    )


def _record_consent_idempotent(
    db: Session,
    *,
    visitor_session_id: str | None,
    conversation_id: str | None,
    lead_id: str | None,
    purpose: Literal["chat_ai_processing", "contact_follow_up"],
    state: Literal["granted", "withdrawn"],
    policy_version: str,
    source: Literal["chat_ui", "handoff_form", "api"],
) -> ConsentRecordModel:
    latest = db.scalar(
        select(ConsentRecordModel)
        .where(
            ConsentRecordModel.conversation_id == conversation_id,
            ConsentRecordModel.purpose == purpose,
            ConsentRecordModel.policy_version == policy_version,
        )
        .order_by(ConsentRecordModel.created_at.desc(), ConsentRecordModel.id.desc())
    )
    if latest is not None and latest.state == state:
        return latest

    record = ConsentRecordModel(
        id=uuid.uuid4().hex,
        visitor_session_id=visitor_session_id,
        conversation_id=conversation_id,
        lead_id=lead_id,
        purpose=purpose,
        state=state,
        policy_version=policy_version,
        source=source,
        created_at=datetime.now(timezone.utc),
    )
    db.add(record)
    return record


@app.get("/api/privacy/policy")
def get_privacy_policy():
    return {"policy_version": settings.privacy_policy_version}


@app.post(
    "/api/conversations/{conversation_id}/handoff",
    response_model=HandoffCreateResponse,
)
def request_handoff(
    request: Request,
    conversation_id: str,
    payload: HandoffCreateRequest,
    response: Response,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    require_owned_conversation(conversation_id, visitor_session, db)
    enforce_rate_limit(
        db,
        endpoint="handoff_request",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_handoff_session_limit,
        window_seconds=settings.rl_handoff_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="handoff_request",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_handoff_ip_limit,
        window_seconds=settings.rl_handoff_window_seconds,
    )

    if not payload.follow_up_consent:
        raise HTTPException(
            status_code=422,
            detail="Explicit follow-up consent is required before submitting contact details.",
        )
    if payload.policy_version != settings.privacy_policy_version:
        raise HTTPException(
            status_code=422,
            detail="Invalid or outdated privacy policy version.",
        )

    lead = db.scalar(
        select(LeadRecord).where(LeadRecord.conversation_id == conversation_id)
    )
    handoff, _ = create_or_update_handoff(
        db,
        conversation_id=conversation_id,
        lead=lead,
        reason=payload.reason,
        contact_name=payload.contact_name,
        contact_email=payload.contact_email,
        contact_phone=payload.contact_phone,
        notes=payload.notes,
    )
    _record_consent_idempotent(
        db,
        visitor_session_id=visitor_session.id,
        conversation_id=conversation_id,
        lead_id=lead.id if lead is not None else None,
        purpose="contact_follow_up",
        state="granted",
        policy_version=payload.policy_version,
        source="handoff_form",
    )
    # Rotate visitor session token upon PII/contact elevation while preserving ownership.
    rotate_visitor_session(db, response, visitor_session)
    db.commit()
    db.refresh(handoff)
    return HandoffCreateResponse(
        id=handoff.id,
        conversation_id=handoff.conversation_id,
        reason=handoff.reason,
        status=handoff.status,
        created_at=handoff.created_at,
    )


@app.post(
    "/api/conversations/{conversation_id}/consent",
    response_model=ConsentRecordResponse,
)
def record_conversation_consent(
    request: Request,
    conversation_id: str,
    payload: ConsentUpdateRequest,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    require_owned_conversation(conversation_id, visitor_session, db)
    enforce_rate_limit(
        db,
        endpoint="consent_update",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_session_auth_limit,
        window_seconds=settings.rl_session_auth_window_seconds,
    )
    if payload.policy_version != settings.privacy_policy_version:
        raise HTTPException(
            status_code=422,
            detail="Invalid or outdated privacy policy version.",
        )
    lead = db.scalar(
        select(LeadRecord).where(LeadRecord.conversation_id == conversation_id)
    )
    record = _record_consent_idempotent(
        db,
        visitor_session_id=visitor_session.id,
        conversation_id=conversation_id,
        lead_id=lead.id if lead is not None else None,
        purpose=payload.purpose,
        state=payload.state,
        policy_version=payload.policy_version,
        source=payload.source,
    )
    db.commit()
    db.refresh(record)
    return ConsentRecordResponse(
        id=record.id,
        purpose=record.purpose,
        state=record.state,
        policy_version=record.policy_version,
        source=record.source,
        created_at=record.created_at,
    )


@app.get("/api/conversations/{conversation_id}/export")
def export_visitor_conversation(
    conversation_id: str,
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    require_owned_conversation(conversation_id, visitor_session, db)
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

    consents = list(
        db.scalars(
            select(ConsentRecordModel)
            .where(ConsentRecordModel.conversation_id == conversation_id)
            .order_by(ConsentRecordModel.created_at.asc())
        ).all()
    )
    return {
        "policy_version": settings.privacy_policy_version,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "conversation": {
            "id": conversation.id,
            "title": conversation.title,
            "status": conversation.status,
            "preferred_language": conversation.preferred_language,
            "created_at": conversation.created_at.isoformat(),
        },
        "messages": [
            {
                "id": msg.id,
                "role": msg.role,
                "content": msg.content,
                "created_at": msg.created_at.isoformat(),
                "attachment": (
                    {
                        "id": msg.attachment.id,
                        "original_filename": msg.attachment.original_filename,
                        "mime_type": msg.attachment.mime_type,
                        "size_bytes": msg.attachment.size_bytes,
                    }
                    if msg.attachment is not None
                    else None
                ),
            }
            for msg in conversation.messages
        ],
        "consent_records": [
            {
                "id": c.id,
                "purpose": c.purpose,
                "state": c.state,
                "policy_version": c.policy_version,
                "source": c.source,
                "created_at": c.created_at.isoformat(),
            }
            for c in consents
        ],
    }


@app.post(
    "/api/conversations/{conversation_id}/privacy-request",
    response_model=PrivacyRequestResponse,
)
def submit_visitor_privacy_request(
    request: Request,
    conversation_id: str,
    payload: PrivacyRequestCreate,
    response: Response,
    _: None = Depends(require_visitor_origin_check),
    visitor_session: VisitorSessionRecord = Depends(require_visitor_session),
    db: Session = Depends(get_db),
):
    conversation = require_owned_conversation(conversation_id, visitor_session, db)
    enforce_rate_limit(
        db,
        endpoint="privacy_request",
        scope_type="session",
        scope_id=visitor_session.id,
        limit=settings.rl_handoff_session_limit,
        window_seconds=settings.rl_handoff_window_seconds,
    )
    enforce_rate_limit(
        db,
        endpoint="privacy_request",
        scope_type="ip",
        scope_id=get_client_ip(request),
        limit=settings.rl_handoff_ip_limit,
        window_seconds=settings.rl_handoff_window_seconds,
    )

    if payload.request_type == "export":
        return PrivacyRequestResponse(
            outcome="export_ready",
            message="Your conversation export is available immediately.",
            status="completed",
        )

    if conversation_has_active_sales_record(db, conversation_id):
        existing = db.scalar(
            select(PrivacyRequestModel).where(
                PrivacyRequestModel.conversation_id == conversation_id,
                PrivacyRequestModel.request_type == "delete",
                PrivacyRequestModel.status == "open",
            )
        )
        if existing is not None:
            return PrivacyRequestResponse(
                outcome="review_requested",
                request_id=existing.id,
                status=existing.status,
                message="A deletion review request is already open for this conversation.",
            )

        req_row = PrivacyRequestModel(
            id=uuid.uuid4().hex,
            conversation_id=conversation_id,
            visitor_session_id=visitor_session.id,
            request_type="delete",
            status="open",
            contact_email=payload.contact_email.strip() if payload.contact_email else None,
            created_at=datetime.now(timezone.utc),
        )
        db.add(req_row)
        db.commit()
        return PrivacyRequestResponse(
            outcome="review_requested",
            request_id=req_row.id,
            status=req_row.status,
            message=(
                "Your deletion request has been submitted for team review because this "
                "conversation is linked to an active inquiry or follow-up."
            ),
        )

    # Self-service deletion: no active lead or handoff blocks deletion.
    _, job_ids = delete_conversation_and_related(db, conversation, delete_lead=True)
    remaining_convs = int(
        db.scalar(
            select(func.count(ConversationRecord.id)).where(
                ConversationRecord.visitor_session_id == visitor_session.id,
                ConversationRecord.id != conversation_id,
            )
        )
        or 0
    )
    if remaining_convs == 0:
        revoke_visitor_session(db, visitor_session, response)
    db.commit()
    process_storage_deletion_jobs(db, job_ids=job_ids)

    return PrivacyRequestResponse(
        outcome="deleted_immediately",
        status="completed",
        message="Your conversation and associated files have been permanently deleted.",
    )

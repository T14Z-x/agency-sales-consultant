import inspect
import logging
import uuid
from datetime import datetime, timezone
from time import perf_counter
from typing import Literal

from fastapi import Depends, FastAPI, File, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.admin_auth import allowed_origins_list
from app.admin_routes import router as admin_router
from app.config import settings
from app.database import database_is_available, get_db
from app.llm_adapter import (
    ImageInput,
    ModelConfigurationError,
    ModelProviderError,
    RepeatedReplyError,
    extract_profile_facts,
    generate_reply,
    generate_reply_with_image,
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
from app.models import Conversation as ConversationRecord
from app.models import Lead as LeadRecord
from app.models import Message as MessageRecord
from app.models import MessageAttachment as MessageAttachmentRecord
from app.schemas import (
    AttachmentSummary,
    AttachmentUploadResponse,
    Conversation,
    ConversationCreateRequest,
    HandoffCreateRequest,
    HandoffCreateResponse,
    Message,
    MessageCreateRequest,
    MessageResponse,
    ProcessingStep,
)
from app.storage import (
    StorageError,
    detect_image_mime_type,
    read_image_bytes,
    sanitize_filename,
    save_image,
)
from app.url_audit import (
    audit_website_url,
    extract_first_url,
    format_audit_for_sales_context,
)

logger = logging.getLogger(__name__)
MAX_CONTEXT_MESSAGES = 12
UPLOAD_CHUNK_SIZE = 64 * 1024

app = FastAPI(
    title="AI Sales Consultant API",
    version="0.1.0",
    description="Minimal API foundation for the consultative sales workflow.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins_list(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(admin_router)


@app.get("/health")
def get_health_status():
    return {
        "status": "ok",
        "app": settings.app_name,
        "environment": settings.app_env,
        "provider": settings.llm_provider,
        "database_connected": database_is_available(),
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


@app.post("/api/conversations", response_model=Conversation)
def create_conversation(
    payload: ConversationCreateRequest,
    db: Session = Depends(get_db),
):
    conversation = ConversationRecord(
        id=uuid.uuid4().hex,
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
def get_conversation(conversation_id: str, db: Session = Depends(get_db)):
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
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return _serialize_conversation(conversation)


@app.post(
    "/api/conversations/{conversation_id}/attachments",
    response_model=AttachmentUploadResponse,
    status_code=201,
)
async def upload_attachment(
    conversation_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    conversation = db.get(ConversationRecord, conversation_id)
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")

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
        logger.error("Failed to store uploaded image: %s", error)
        raise HTTPException(
            status_code=500,
            detail="Could not store the uploaded image.",
        ) from error

    attachment = MessageAttachmentRecord(
        id=attachment_id,
        conversation_id=conversation_id,
        message_id=None,
        storage_key=storage_key,
        original_filename=sanitize_filename(file.filename),
        mime_type=detected_mime,
        size_bytes=total_bytes,
        sha256=sha256_hex,
        created_at=datetime.now(timezone.utc),
    )
    db.add(attachment)
    db.commit()
    db.refresh(attachment)

    return AttachmentUploadResponse(
        id=attachment.id,
        conversation_id=attachment.conversation_id,
        mime_type=attachment.mime_type,
        original_filename=attachment.original_filename,
        size_bytes=attachment.size_bytes,
        url=_attachment_url(attachment.conversation_id, attachment.id),
        created_at=attachment.created_at,
    )


@app.get("/api/conversations/{conversation_id}/attachments/{attachment_id}")
def get_attachment(
    conversation_id: str,
    attachment_id: str,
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
    conversation_id: str,
    payload: MessageCreateRequest,
    db: Session = Depends(get_db),
):
    trace: list[ProcessingStep] = []
    _record_processing_step(
        trace,
        "request_validated",
        "FastAPI validated the incoming message.",
    )
    step_started = perf_counter()
    conversation = db.execute(
        select(ConversationRecord)
        .where(ConversationRecord.id == conversation_id)
        .with_for_update()
    ).scalar_one_or_none()
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    _record_processing_step(
        trace,
        "conversation_loaded",
        "FastAPI loaded the conversation from PostgreSQL.",
        started_at=step_started,
    )

    step_started = perf_counter()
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
            raise HTTPException(status_code=409, detail="Duplicate client message ID")
        previous_reply = db.scalar(
            select(MessageRecord).where(
                MessageRecord.conversation_id == conversation_id,
                MessageRecord.sequence_no == user_message.sequence_no + 1,
                MessageRecord.role == "assistant",
            )
        )
        if previous_reply is not None:
            _record_processing_step(
                trace,
                "idempotency_replay",
                "The API reused the previously stored reply for this message ID.",
                status="replayed",
                started_at=step_started,
            )
            return MessageResponse.model_validate(
                _serialize_message(previous_reply)
            ).model_copy(update={"processing_trace": trace})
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
                raise HTTPException(status_code=404, detail="Attachment not found")
            if attachment.message_id is not None:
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

    image_input: ImageInput | None = None
    if attachment is not None:
        step_started = perf_counter()
        try:
            image_bytes = read_image_bytes(attachment.storage_key)
        except (FileNotFoundError, StorageError) as error:
            _record_processing_step(
                trace,
                "attachment_loaded",
                "Could not load the attached image from storage.",
                status="failed",
                started_at=step_started,
            )
            db.commit()
            raise HTTPException(
                status_code=503,
                detail=_trace_error(
                    "Your message was saved, but the attached image could not be read.",
                    trace,
                ),
            ) from error
        image_input = ImageInput(data=image_bytes, mime_type=attachment.mime_type)
        _record_processing_step(
            trace,
            "attachment_loaded",
            "Loaded the attached image for visual analysis.",
            started_at=step_started,
        )

    step_started = perf_counter()
    lead = None
    sales_context: str | None = None
    try:
        extracted = extract_profile_facts(context_messages)
    except ModelProviderError:
        extracted = ExtractedProfileUpdate()

    lead = upsert_lead_and_merge_facts(
        db,
        conversation_id=conversation_id,
        extracted=extracted,
        evidence_message_id=user_message.id,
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

    sales_context = build_sales_context_prompt(
        lead,
        approved_services,
        approved_knowledge=approved_knowledge,
        active_handoff=active_handoff,
        website_audit_text=website_audit_text,
    )

    visual_summary: str | None = None
    try:
        if image_input is not None:
            if "sales_context" in inspect.signature(generate_reply_with_image).parameters:
                assistant_reply_text, visual_summary = generate_reply_with_image(
                    context_messages,
                    image=image_input,
                    preferred_language=conversation.preferred_language,
                    sales_context=sales_context,
                )
            else:
                assistant_reply_text, visual_summary = generate_reply_with_image(
                    context_messages,
                    image=image_input,
                    preferred_language=conversation.preferred_language,
                )
        else:
            if "sales_context" in inspect.signature(generate_reply).parameters:
                assistant_reply_text = generate_reply(
                    context_messages,
                    preferred_language=conversation.preferred_language,
                    sales_context=sales_context,
                )
            else:
                assistant_reply_text = generate_reply(
                    context_messages,
                    preferred_language=conversation.preferred_language,
                )
    except ModelConfigurationError as error:
        _record_processing_step(
            trace,
            "reply_generated",
            "Gemini reply generation could not start because configuration is missing.",
            status="failed",
            started_at=step_started,
        )
        step_started = perf_counter()
        db.commit()
        _record_processing_step(
            trace,
            "turn_persisted",
            "PostgreSQL saved the prospect message; no assistant reply was saved.",
            started_at=step_started,
        )
        logger.error("Model provider configuration is missing or invalid: %s", error)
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
        db.commit()
        _record_processing_step(
            trace,
            "turn_persisted",
            "PostgreSQL saved the prospect message; no assistant reply was saved.",
            started_at=step_started,
        )
        logger.warning("Model provider returned a repeated assistant reply")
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
        db.commit()
        _record_processing_step(
            trace,
            "turn_persisted",
            "PostgreSQL saved the prospect message; no assistant reply was saved.",
            started_at=step_started,
        )
        logger.warning("Model provider request failed: %s", type(error).__name__)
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
    if attachment is not None and visual_summary is not None:
        attachment.visual_summary = visual_summary
        if lead is not None:
            upsert_lead_and_merge_facts(
                db,
                conversation_id=conversation_id,
                extracted=ExtractedProfileUpdate(
                    design_preferences=ExtractedField(
                        value=visual_summary[:500],
                        evidence_quote="Visual summary from uploaded image",
                    )
                ),
                evidence_message_id=user_message.id,
            )
            recompute_lead_intelligence(db, lead)

    assistant_message = MessageRecord(
        id=uuid.uuid4().hex,
        conversation_id=conversation_id,
        sequence_no=user_message.sequence_no + 1,
        role="assistant",
        content=assistant_reply_text,
    )
    db.add(assistant_message)
    step_started = perf_counter()
    try:
        db.commit()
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
            "handoff_suggested": bool(
                active_handoff is not None
                and not (active_handoff.contact_email or active_handoff.contact_phone)
            ),
            "handoff_id": active_handoff.id if active_handoff is not None else None,
        }
    )


@app.post(
    "/api/conversations/{conversation_id}/handoff",
    response_model=HandoffCreateResponse,
)
def request_handoff(
    conversation_id: str,
    payload: HandoffCreateRequest,
    db: Session = Depends(get_db),
):
    conversation = db.get(ConversationRecord, conversation_id)
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")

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
    db.commit()
    db.refresh(handoff)
    return HandoffCreateResponse(
        id=handoff.id,
        conversation_id=handoff.conversation_id,
        reason=handoff.reason,
        status=handoff.status,
        created_at=handoff.created_at,
    )

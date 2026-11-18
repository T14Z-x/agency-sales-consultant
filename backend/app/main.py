import logging
import uuid
from datetime import datetime, timezone
from time import perf_counter
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.config import settings
from app.database import database_is_available, get_db
from app.llm_adapter import (
    ModelConfigurationError,
    ModelProviderError,
    RepeatedReplyError,
    generate_reply,
)
from app.models import Conversation as ConversationRecord
from app.models import Message as MessageRecord
from app.schemas import (
    Conversation,
    ConversationCreateRequest,
    MessageCreateRequest,
    MessageResponse,
    ProcessingStep,
)

logger = logging.getLogger(__name__)
MAX_CONTEXT_MESSAGES = 12

app = FastAPI(
    title="AI Sales Consultant API",
    version="0.1.0",
    description="Minimal API foundation for the consultative sales workflow.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_methods=["*"],
    allow_headers=["*"],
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
    return Conversation.model_validate(conversation)


@app.get("/api/conversations/{conversation_id}", response_model=Conversation)
def get_conversation(conversation_id: str, db: Session = Depends(get_db)):
    statement = (
        select(ConversationRecord)
        .options(selectinload(ConversationRecord.messages))
        .where(ConversationRecord.id == conversation_id)
    )
    conversation = db.execute(statement).scalar_one_or_none()
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return Conversation.model_validate(conversation)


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
    user_message = db.get(MessageRecord, payload.client_message_id)
    if user_message is not None:
        if (
            user_message.role != "user"
            or user_message.conversation_id != conversation_id
            or user_message.content != payload.content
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
            return MessageResponse.model_validate(previous_reply).model_copy(
                update={"processing_trace": trace}
            )
    else:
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
    if payload.preferred_language is not None:
        conversation.preferred_language = payload.preferred_language
    _record_processing_step(
        trace,
        "idempotency_check",
        "No previous reply was found for this message ID; processing a new turn.",
        started_at=step_started,
    )

    step_started = perf_counter()
    history = db.scalars(
        select(MessageRecord)
        .where(MessageRecord.conversation_id == conversation_id)
        .order_by(MessageRecord.sequence_no.desc())
        .limit(MAX_CONTEXT_MESSAGES)
    ).all()
    history.reverse()
    _record_processing_step(
        trace,
        "context_loaded",
        "PostgreSQL supplied the recent conversation context.",
        started_at=step_started,
    )
    step_started = perf_counter()
    try:
        assistant_reply_text = generate_reply(
            [(message.role, message.content) for message in history],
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
    return MessageResponse.model_validate(assistant_message).model_copy(
        update={"processing_trace": trace}
    )

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ProcessingStep(BaseModel):
    id: str
    label: str
    status: Literal["completed", "failed", "replayed"]
    duration_ms: float | None = Field(default=None, ge=0)


class AttachmentSummary(BaseModel):
    id: str
    mime_type: str
    original_filename: str
    size_bytes: int
    url: str


class AttachmentUploadResponse(AttachmentSummary):
    conversation_id: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class Message(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    role: str
    content: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    attachment: AttachmentSummary | None = None


class MessageResponse(Message):
    processing_trace: list[ProcessingStep] = Field(default_factory=list)
    handoff_suggested: bool = False
    handoff_id: str | None = None


class HandoffCreateRequest(BaseModel):
    reason: Literal[
        "human_requested",
        "quote_requested",
        "discovery_required",
        "other",
    ] = "human_requested"
    contact_name: str | None = Field(default=None, max_length=255)
    contact_email: str | None = Field(default=None, max_length=255)
    contact_phone: str | None = Field(default=None, max_length=64)
    notes: str | None = Field(default=None, max_length=2000)
    follow_up_consent: bool = False
    policy_version: str = Field(default="privacy_policy_v1", min_length=1, max_length=32)


class HandoffCreateResponse(BaseModel):
    id: str
    conversation_id: str
    reason: str
    status: str
    created_at: datetime


class ConsentUpdateRequest(BaseModel):
    purpose: Literal["chat_ai_processing", "contact_follow_up"]
    state: Literal["granted", "withdrawn"]
    policy_version: str = Field(min_length=1, max_length=32)
    source: Literal["chat_ui", "handoff_form", "api"] = "chat_ui"


class ConsentRecordResponse(BaseModel):
    id: str
    purpose: str
    state: str
    policy_version: str
    source: str
    created_at: datetime


class PrivacyRequestCreate(BaseModel):
    request_type: Literal["export", "delete"]
    contact_email: str | None = Field(default=None, max_length=255)


class PrivacyRequestResponse(BaseModel):
    outcome: Literal["deleted_immediately", "review_requested", "export_ready"]
    message: str
    request_id: str | None = None
    status: str | None = None


class ConversationCreateRequest(BaseModel):
    title: str = Field(default="New conversation", max_length=255)
    initial_message: str | None = Field(default=None, max_length=4000)
    preferred_language: Literal["auto", "en", "bn"] = "auto"


class MessageCreateRequest(BaseModel):
    client_message_id: str = Field(min_length=1, max_length=64)
    content: str = Field(min_length=1, max_length=4000)
    preferred_language: Literal["auto", "en", "bn"] | None = None
    attachment_id: str | None = Field(default=None, min_length=1, max_length=64)


class Conversation(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    title: str
    status: str = "active"
    preferred_language: Literal["auto", "en", "bn"] = "auto"
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    messages: list[Message] = Field(default_factory=list)

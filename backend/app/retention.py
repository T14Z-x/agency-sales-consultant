"""Retention cleanup and complete PII deletion engine (M4.3).

All retention rules are strictly bounded to approved policies:
- Unlinked uploaded files older than 24 hours.
- Expired or revoked visitor/admin sessions after 30 days.
- Inactive conversations older than 180 days without active leads, open/in-progress
  handoffs, or unresolved privacy requests.

Never deletes AIUsageLog or AuditLog financial/security records.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.config import settings
from app.models import (
    AIUsageLog,
    AdminSession,
    ConsentRecord,
    Conversation,
    HandoffRequest,
    Lead,
    Message,
    MessageAttachment,
    PrivacyRequest,
    VisitorSession,
)
from app.storage import StorageError, delete_image

ACTIVE_LEAD_STAGES = ("qualified", "handoff", "won")
ACTIVE_HANDOFF_STATUSES = ("open", "in_progress")


@dataclass
class RetentionRunSummary:
    dry_run: bool
    orphan_uploads_deleted: int = 0
    expired_visitor_sessions_deleted: int = 0
    expired_admin_sessions_deleted: int = 0
    inactive_conversations_deleted: int = 0
    storage_errors: list[str] = field(default_factory=list)


def conversation_has_active_sales_record(db: Session, conversation_id: str) -> bool:
    """Return True if a conversation has an active handoff or active sales lead."""
    active_handoff = db.scalar(
        select(HandoffRequest.id).where(
            HandoffRequest.conversation_id == conversation_id,
            HandoffRequest.status.in_(ACTIVE_HANDOFF_STATUSES),
        )
    )
    if active_handoff is not None:
        return True

    lead = db.scalar(select(Lead).where(Lead.conversation_id == conversation_id))
    if lead is not None:
        if lead.stage in ACTIVE_LEAD_STAGES:
            return True
        if (lead.contact_email and lead.contact_email.strip()) or (
            lead.contact_phone and lead.contact_phone.strip()
        ):
            return True
    return False


def delete_lead_and_related(db: Session, lead: Lead) -> None:
    """Delete a lead and its cascading profile facts and internal notes."""
    db.delete(lead)


def delete_conversation_and_related(
    db: Session,
    conversation: Conversation,
    *,
    delete_lead: bool = True,
) -> tuple[int, list[str]]:
    """Stage full deletion of a conversation, attachments, and optional lead PII.

    Returns (deleted_attachment_count, storage_keys_to_unlink).
    Caller must commit the DB transaction and then unlink storage keys via
    unlink_storage_keys().
    """
    attachments = list(
        db.scalars(
            select(MessageAttachment).where(
                MessageAttachment.conversation_id == conversation.id
            )
        ).all()
    )
    storage_keys = [att.storage_key for att in attachments]

    if delete_lead:
        lead = db.scalar(select(Lead).where(Lead.conversation_id == conversation.id))
        if lead is not None:
            db.execute(
                update(ConsentRecord)
                .where(ConsentRecord.lead_id == lead.id)
                .values(lead_id=None)
                .execution_options(synchronize_session=False)
            )
            delete_lead_and_related(db, lead)

    db.execute(
        update(AIUsageLog)
        .where(AIUsageLog.conversation_id == conversation.id)
        .values(conversation_id=None)
        .execution_options(synchronize_session=False)
    )
    db.execute(
        update(ConsentRecord)
        .where(ConsentRecord.conversation_id == conversation.id)
        .values(conversation_id=None)
        .execution_options(synchronize_session=False)
    )
    db.execute(
        update(PrivacyRequest)
        .where(PrivacyRequest.conversation_id == conversation.id)
        .values(conversation_id=None)
        .execution_options(synchronize_session=False)
    )

    for att in attachments:
        db.delete(att)
    db.delete(conversation)
    return len(storage_keys), storage_keys


def unlink_storage_keys(storage_keys: list[str]) -> list[str]:
    """Delete physical files safely, returning any keys that failed to unlink."""
    failed: list[str] = []
    for key in storage_keys:
        try:
            delete_image(key)
        except (StorageError, OSError):
            failed.append(key)
    return failed


def run_retention_cleanup(
    db: Session,
    *,
    dry_run: bool = True,
    batch_size: int = 100,
    now: datetime | None = None,
) -> RetentionRunSummary:
    """Execute or simulate approved retention rules idempotently in bounded batches."""
    current_time = now or datetime.now(timezone.utc)
    summary = RetentionRunSummary(dry_run=dry_run)

    # 1. Unlinked uploaded files older than 24 hours
    orphan_cutoff = current_time - timedelta(hours=settings.retention_orphan_upload_hours)
    orphan_rows = list(
        db.scalars(
            select(MessageAttachment)
            .where(
                MessageAttachment.message_id.is_(None),
                MessageAttachment.created_at < orphan_cutoff,
            )
            .limit(batch_size)
        ).all()
    )
    summary.orphan_uploads_deleted = len(orphan_rows)
    orphan_keys = [row.storage_key for row in orphan_rows]
    if not dry_run and orphan_rows:
        for row in orphan_rows:
            db.delete(row)
        db.commit()
        summary.storage_errors.extend(unlink_storage_keys(orphan_keys))

    # 2. Expired or revoked visitor sessions after 30 days
    session_cutoff = current_time - timedelta(days=settings.retention_expired_session_days)
    visitor_session_ids = list(
        db.scalars(
            select(VisitorSession.id)
            .where(
                or_(
                    VisitorSession.expires_at < session_cutoff,
                    VisitorSession.revoked_at < session_cutoff,
                )
            )
            .limit(batch_size)
        ).all()
    )
    summary.expired_visitor_sessions_deleted = len(visitor_session_ids)
    if not dry_run and visitor_session_ids:
        db.execute(
            delete(VisitorSession).where(VisitorSession.id.in_(visitor_session_ids))
        )
        db.commit()

    # 3. Expired or revoked admin sessions after 30 days
    admin_session_ids = list(
        db.scalars(
            select(AdminSession.id)
            .where(
                or_(
                    AdminSession.expires_at < session_cutoff,
                    AdminSession.revoked_at < session_cutoff,
                )
            )
            .limit(batch_size)
        ).all()
    )
    summary.expired_admin_sessions_deleted = len(admin_session_ids)
    if not dry_run and admin_session_ids:
        db.execute(delete(AdminSession).where(AdminSession.id.in_(admin_session_ids)))
        db.commit()

    # 4. Inactive conversations older than 180 days without active leads, handoffs, or open privacy requests
    conv_cutoff = current_time - timedelta(days=settings.retention_inactive_conversation_days)
    last_msg_subq = (
        select(
            Message.conversation_id,
            func.max(Message.created_at).label("last_msg_at"),
        )
        .group_by(Message.conversation_id)
        .subquery()
    )
    candidate_convs = list(
        db.scalars(
            select(Conversation)
            .outerjoin(last_msg_subq, Conversation.id == last_msg_subq.c.conversation_id)
            .where(
                Conversation.created_at < conv_cutoff,
                or_(
                    last_msg_subq.c.last_msg_at.is_(None),
                    last_msg_subq.c.last_msg_at < conv_cutoff,
                ),
            )
            .limit(batch_size)
        ).all()
    )

    eligible_convs: list[Conversation] = []
    for conv in candidate_convs:
        if conversation_has_active_sales_record(db, conv.id):
            continue
        open_privacy = db.scalar(
            select(PrivacyRequest.id).where(
                PrivacyRequest.conversation_id == conv.id,
                PrivacyRequest.status == "open",
            )
        )
        if open_privacy is not None:
            continue
        eligible_convs.append(conv)

    summary.inactive_conversations_deleted = len(eligible_convs)
    if not dry_run and eligible_convs:
        keys_to_unlink: list[str] = []
        for conv in eligible_convs:
            _, keys = delete_conversation_and_related(db, conv, delete_lead=True)
            keys_to_unlink.extend(keys)
        db.commit()
        summary.storage_errors.extend(unlink_storage_keys(keys_to_unlink))

    return summary

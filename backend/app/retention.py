"""Retention cleanup, consent state lookup, and durable PII/file deletion engine (M4.3).

All retention rules are strictly bounded to approved policies:
- Unlinked uploaded files older than 24 hours.
- Expired or revoked visitor/admin sessions after 30 days.
- Inactive conversations older than 180 days without active leads, open/in-progress
  handoffs, or unresolved privacy requests.

Failed physical file deletions are persisted in `storage_deletion_jobs` for
idempotent retry without exposing internal storage keys to public APIs.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import uuid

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
    StorageDeletionJob,
    VisitorSession,
)
from app.storage import StorageError, delete_image

ACTIVE_LEAD_STAGES = ("qualified", "handoff", "won")
ACTIVE_HANDOFF_STATUSES = ("open", "in_progress")


class AIConsentWithdrawnError(RuntimeError):
    """Raised when chat_ai_processing consent has been withdrawn for a conversation."""


@dataclass
class RetentionRunSummary:
    dry_run: bool
    orphan_uploads_deleted: int = 0
    expired_visitor_sessions_deleted: int = 0
    expired_admin_sessions_deleted: int = 0
    inactive_conversations_deleted: int = 0
    pending_storage_deletions: int = 0
    storage_deletions_completed: int = 0
    storage_deletions_failed: int = 0


def is_ai_processing_consent_withdrawn(db: Session, conversation_id: str) -> bool:
    """Return True if the latest chat_ai_processing consent for this conversation is withdrawn."""
    latest = db.scalar(
        select(ConsentRecord)
        .where(
            ConsentRecord.conversation_id == conversation_id,
            ConsentRecord.purpose == "chat_ai_processing",
        )
        .order_by(ConsentRecord.created_at.desc(), ConsentRecord.id.desc())
    )
    return latest is not None and latest.state == "withdrawn"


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
    db.execute(
        update(ConsentRecord)
        .where(ConsentRecord.lead_id == lead.id)
        .values(lead_id=None)
        .execution_options(synchronize_session=False)
    )
    db.delete(lead)


def enqueue_storage_deletion_jobs(db: Session, storage_keys: list[str]) -> list[str]:
    """Create durable pending deletion jobs inside the caller's DB transaction."""
    job_ids: list[str] = []
    now = datetime.now(timezone.utc)
    for key in storage_keys:
        job_id = uuid.uuid4().hex
        db.add(
            StorageDeletionJob(
                id=job_id,
                storage_key=key,
                status="pending",
                attempt_count=0,
                created_at=now,
            )
        )
        job_ids.append(job_id)
    return job_ids


def process_storage_deletion_jobs(
    db: Session,
    *,
    job_ids: list[str] | None = None,
    limit: int = 100,
) -> tuple[int, int]:
    """Attempt physical file deletion for pending jobs; return (completed, failed) counts."""
    stmt = (
        select(StorageDeletionJob)
        .where(StorageDeletionJob.status == "pending")
        .order_by(StorageDeletionJob.created_at.asc())
        .limit(limit)
    )
    if job_ids is not None:
        if not job_ids:
            return 0, 0
        stmt = stmt.where(StorageDeletionJob.id.in_(job_ids))

    jobs = list(db.scalars(stmt).all())
    if not jobs:
        return 0, 0

    completed = 0
    failed = 0
    now = datetime.now(timezone.utc)
    for job in jobs:
        job.attempt_count += 1
        try:
            delete_image(job.storage_key)
        except FileNotFoundError:
            # Already absent on disk -> treat as successfully deleted.
            job.status = "completed"
            job.last_error = None
            job.completed_at = now
            completed += 1
        except (StorageError, OSError) as exc:
            job.last_error = f"{type(exc).__name__}: {exc}"[:500]
            failed += 1
        else:
            job.status = "completed"
            job.last_error = None
            job.completed_at = now
            completed += 1

    db.commit()
    return completed, failed


def delete_conversation_and_related(
    db: Session,
    conversation: Conversation,
    *,
    delete_lead: bool = True,
) -> tuple[int, list[str]]:
    """Stage full deletion of a conversation, attachments, and durable storage jobs.

    Returns (deleted_attachment_count, queued_storage_job_ids).
    Caller must commit the DB transaction and then call process_storage_deletion_jobs().
    """
    attachments = list(
        db.scalars(
            select(MessageAttachment).where(
                MessageAttachment.conversation_id == conversation.id
            )
        ).all()
    )
    storage_keys = [att.storage_key for att in attachments]
    job_ids = enqueue_storage_deletion_jobs(db, storage_keys)

    if delete_lead:
        lead = db.scalar(select(Lead).where(Lead.conversation_id == conversation.id))
        if lead is not None:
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
    return len(storage_keys), job_ids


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
    if not dry_run and orphan_rows:
        enqueue_storage_deletion_jobs(db, [row.storage_key for row in orphan_rows])
        for row in orphan_rows:
            db.delete(row)
        db.commit()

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
        for conv in eligible_convs:
            delete_conversation_and_related(db, conv, delete_lead=True)
        db.commit()

    # 5. Process any pending durable storage deletion jobs (including retries from prior failures)
    if dry_run:
        summary.pending_storage_deletions = int(
            db.scalar(
                select(func.count(StorageDeletionJob.id)).where(
                    StorageDeletionJob.status == "pending"
                )
            )
            or 0
        )
    else:
        completed, failed = process_storage_deletion_jobs(db, limit=batch_size)
        summary.storage_deletions_completed = completed
        summary.storage_deletions_failed = failed
        summary.pending_storage_deletions = int(
            db.scalar(
                select(func.count(StorageDeletionJob.id)).where(
                    StorageDeletionJob.status == "pending"
                )
            )
            or 0
        )

    return summary

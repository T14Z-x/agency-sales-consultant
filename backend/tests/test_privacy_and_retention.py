"""Tests for M4.3 Consent, Privacy Notice, Data Export, Complete Deletion & Retention."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import (
    AIUsageLog,
    AdminSession,
    AdminUser,
    AuditLog,
    ConsentRecord,
    Conversation,
    HandoffRequest,
    Lead,
    LeadNote,
    Message,
    MessageAttachment,
    PrivacyRequest,
    ProfileFact,
    VisitorSession,
)
from app.retention import run_retention_cleanup
from app.storage import StorageError

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def privacy_env(tmp_path, monkeypatch):
    upload_dir = tmp_path / "uploads"
    monkeypatch.setattr(settings, "upload_dir", str(upload_dir))
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)

    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id="admin-1",
                    email="admin@agency.local",
                    password_hash=hash_password("SuperSecureAdmin123!"),
                    full_name="Agency Admin",
                    role="admin",
                    is_active=True,
                ),
                AdminUser(
                    id="op-1",
                    email="sales@agency.local",
                    password_hash=hash_password("SuperSecureSales123!"),
                    full_name="Sales Operator",
                    role="operator",
                    is_active=True,
                ),
            ]
        )
        db.commit()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield SessionLocal, upload_dir
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def test_consent_validation_versioning_withdrawal_and_no_silent_consent(privacy_env, monkeypatch):
    SessionLocal, _ = privacy_env
    monkeypatch.setattr("app.main.generate_reply", lambda *a, **kw: "Hello! How can I help?")

    with TestClient(app) as client:
        policy_res = client.get("/api/privacy/policy")
        assert policy_res.status_code == 200
        policy_ver = policy_res.json()["policy_version"]

        conv_id = client.post("/api/conversations", json={}).json()["id"]
        assert (
            client.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "m-chat-1", "content": "Need a website"},
            ).status_code
            == 200
        )

        # Ordinary chat must NOT silently create follow-up consent
        with SessionLocal() as db:
            assert db.scalars(select(ConsentRecord)).all() == []

        # Handoff without or false follow_up_consent -> 422 and no handoff/lead contact created
        missing_consent = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_email": "nope@example.com",
                "follow_up_consent": False,
                "policy_version": policy_ver,
            },
        )
        assert missing_consent.status_code == 422

        bad_ver = client.post(
            f"/api/conversations/{conv_id}/handoff",
            json={
                "reason": "human_requested",
                "contact_email": "nope@example.com",
                "follow_up_consent": True,
                "policy_version": "outdated_v0",
            },
        )
        assert bad_ver.status_code == 422

        with SessionLocal() as db:
            assert db.scalars(select(HandoffRequest)).all() == []

        # Valid consent records policy_version and is idempotent on retry
        for _ in range(2):
            ok = client.post(
                f"/api/conversations/{conv_id}/handoff",
                json={
                    "reason": "human_requested",
                    "contact_email": "yes@example.com",
                    "follow_up_consent": True,
                    "policy_version": policy_ver,
                },
            )
            assert ok.status_code == 200

        with SessionLocal() as db:
            consents = list(db.scalars(select(ConsentRecord)).all())
            assert len(consents) == 1
            assert consents[0].purpose == "contact_follow_up"
            assert consents[0].state == "granted"
            assert consents[0].policy_version == policy_ver

        # Withdrawal creates an auditable new row rather than deleting historical grant
        wd = client.post(
            f"/api/conversations/{conv_id}/consent",
            json={
                "purpose": "contact_follow_up",
                "state": "withdrawn",
                "policy_version": policy_ver,
                "source": "chat_ui",
            },
        )
        assert wd.status_code == 200
        with SessionLocal() as db:
            consents = list(
                db.scalars(
                    select(ConsentRecord).order_by(ConsentRecord.created_at.asc())
                ).all()
            )
            assert [c.state for c in consents] == ["granted", "withdrawn"]


def test_visitor_export_ownership_and_secret_exclusion(privacy_env, monkeypatch):
    SessionLocal, _ = privacy_env
    monkeypatch.setattr("app.main.generate_reply", lambda *a, **kw: "Got it!")

    with TestClient(app) as owner, TestClient(app) as other:
        conv_id = owner.post("/api/conversations", json={"title": "My Chat"}).json()["id"]
        owner.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "exp-1", "content": "Hello"},
        )

        # Add internal lead note to ensure it is NEVER exported to visitor
        with SessionLocal() as db:
            lead = db.scalar(select(Lead).where(Lead.conversation_id == conv_id))
            if lead is None:
                lead = Lead(id="lead-exp", conversation_id=conv_id, stage="discovery")
                db.add(lead)
                db.flush()
            db.add(
                LeadNote(
                    id="note-secret",
                    lead_id=lead.id,
                    author_user_id="admin-1",
                    body="INTERNAL_SECRET_DISCOUNT_NOTE",
                )
            )
            db.commit()

        exp = owner.get(f"/api/conversations/{conv_id}/export")
        assert exp.status_code == 200
        assert "INTERNAL_SECRET_DISCOUNT_NOTE" not in exp.text
        assert exp.json()["conversation"]["id"] == conv_id
        assert len(exp.json()["messages"]) == 2

        # Another visitor with their own session gets uniform 404
        assert other.post("/api/conversations", json={}).status_code == 200
        assert other.get(f"/api/conversations/{conv_id}/export").status_code == 404
        assert other.get("/api/conversations/does-not-exist/export").status_code == 404


def test_conditional_visitor_deletion_admin_deletion_and_partial_storage_failure(
    privacy_env, monkeypatch
):
    SessionLocal, upload_dir = privacy_env
    monkeypatch.setattr(
        "app.main.generate_reply_with_image",
        lambda *a, **kw: ("Nice layout!", "Clean SaaS hero"),
    )

    # 1) Eligible self-service deletion (no active lead/handoff) deletes conversation, files, and early discovery lead
    with TestClient(app) as v1:
        c1 = v1.post("/api/conversations", json={}).json()["id"]
        att1 = v1.post(
            f"/api/conversations/{c1}/attachments",
            files={"file": ("shot.png", VALID_PNG_BYTES, "image/png")},
        ).json()["id"]
        v1.post(
            f"/api/conversations/{c1}/messages",
            json={"client_message_id": "del-1", "content": "Check this", "attachment_id": att1},
        )
        assert list(Path(upload_dir).rglob("*.png")) != []

        del_res = v1.post(
            f"/api/conversations/{c1}/privacy-request",
            json={"request_type": "delete"},
        )
        assert del_res.status_code == 200
        assert del_res.json()["outcome"] == "deleted_immediately"
        assert list(Path(upload_dir).rglob("*.png")) == []

        with SessionLocal() as db:
            assert db.get(Conversation, c1) is None
            assert db.scalars(select(Message).where(Message.conversation_id == c1)).all() == []
            assert db.scalars(select(Lead).where(Lead.conversation_id == c1)).all() == []
            # AI usage logs remain preserved without PII link
            usage_rows = list(db.scalars(select(AIUsageLog)).all())
            assert len(usage_rows) >= 1
            assert all(u.conversation_id is None for u in usage_rows)

    # 2) Active handoff/lead creates a privacy_requests review ticket instead of immediate deletion
    with TestClient(app) as v2:
        c2 = v2.post("/api/conversations", json={}).json()["id"]
        v2.post(
            f"/api/conversations/{c2}/handoff",
            json={
                "reason": "human_requested",
                "contact_email": "active@example.com",
                "follow_up_consent": True,
                "policy_version": "privacy_policy_v1",
            },
        )
        req1 = v2.post(
            f"/api/conversations/{c2}/privacy-request",
            json={"request_type": "delete", "contact_email": "active@example.com"},
        )
        assert req1.status_code == 200
        assert req1.json()["outcome"] == "review_requested"
        req_id = req1.json()["request_id"]

        # Duplicate request is idempotent
        req2 = v2.post(
            f"/api/conversations/{c2}/privacy-request",
            json={"request_type": "delete"},
        )
        assert req2.json()["request_id"] == req_id

    # Operator can list privacy requests but cannot complete/reject or delete leads
    with TestClient(app) as op_client:
        op_client.post(
            "/api/admin/auth/login",
            json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
        )
        assert op_client.get("/api/admin/privacy-requests").status_code == 200
        assert (
            op_client.patch(
                f"/api/admin/privacy-requests/{req_id}",
                json={"status": "completed"},
            ).status_code
            == 403
        )
        assert op_client.delete("/api/admin/leads/nonexistent").status_code == 403

    # Admin completes privacy request -> deletes conversation + audit logged
    with TestClient(app) as admin_client:
        admin_client.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        done = admin_client.patch(
            f"/api/admin/privacy-requests/{req_id}",
            json={"status": "completed", "notes": "Approved erasure"},
        )
        assert done.status_code == 200
        assert done.json()["status"] == "completed"

        with SessionLocal() as db:
            assert db.get(Conversation, c2) is None
            assert db.scalar(
                select(AuditLog).where(AuditLog.action == "privacy_request.completed")
            ) is not None

        # Direct admin lead deletion + partial storage failure resilience on conversation delete
        c3 = uuid.uuid4().hex
        l3 = uuid.uuid4().hex
        with SessionLocal() as db:
            db.add(Conversation(id=c3, title="Admin delete test", status="active", preferred_language="en"))
            db.flush()
            db.add(Lead(id=l3, conversation_id=c3, stage="qualified", contact_email="l3@example.com"))
            db.flush()
            db.add(ProfileFact(id="f3", lead_id=l3, field_name="industry", value_text="Retail"))
            db.add(LeadNote(id="n3", lead_id=l3, author_user_id="admin-1", body="Note"))
            db.add(
                MessageAttachment(
                    id="a3",
                    conversation_id=c3,
                    storage_key="missing/path.png",
                    original_filename="path.png",
                    mime_type="image/png",
                    size_bytes=10,
                    sha256="abc",
                )
            )
            db.commit()

        monkeypatch.setattr(
            "app.retention.delete_image",
            lambda key: (_ for _ in ()).throw(StorageError("disk busy")),
        )
        del_conv = admin_client.delete(f"/api/admin/conversations/{c3}")
        assert del_conv.status_code == 200
        assert del_conv.json()["storage_errors"] == ["missing/path.png"]
        with SessionLocal() as db:
            assert db.get(Conversation, c3) is None
            assert db.get(Lead, l3) is None


def test_retention_cleanup_rules_dry_run_and_idempotency(privacy_env):
    SessionLocal, upload_dir = privacy_env
    now = datetime.now(timezone.utc)

    with SessionLocal() as db:
        # 1) Unlinked uploads: >24h deleted, <24h preserved
        old_file = upload_dir / "old_orphan.png"
        old_file.parent.mkdir(parents=True, exist_ok=True)
        old_file.write_bytes(VALID_PNG_BYTES)
        new_file = upload_dir / "new_orphan.png"
        new_file.write_bytes(VALID_PNG_BYTES)

        db.add_all(
            [
                Conversation(id="c-host", title="Host", status="active", preferred_language="en", created_at=now),
                MessageAttachment(
                    id="att-old-orphan",
                    conversation_id="c-host",
                    message_id=None,
                    storage_key="old_orphan.png",
                    original_filename="old.png",
                    mime_type="image/png",
                    size_bytes=10,
                    sha256="1",
                    created_at=now - timedelta(hours=25),
                ),
                MessageAttachment(
                    id="att-new-orphan",
                    conversation_id="c-host",
                    message_id=None,
                    storage_key="new_orphan.png",
                    original_filename="new.png",
                    mime_type="image/png",
                    size_bytes=10,
                    sha256="2",
                    created_at=now - timedelta(hours=2),
                ),
                # 2) Visitor sessions: expired 31d ago purged, expired 10d ago preserved
                VisitorSession(
                    id="vs-old",
                    token_hash="h1",
                    expires_at=now - timedelta(days=31),
                    created_at=now - timedelta(days=40),
                ),
                VisitorSession(
                    id="vs-grace",
                    token_hash="h2",
                    expires_at=now - timedelta(days=10),
                    created_at=now - timedelta(days=20),
                ),
                # 3) Admin sessions: expired 31d ago purged
                AdminSession(
                    id="as-old",
                    user_id="admin-1",
                    token_hash="ah1",
                    expires_at=now - timedelta(days=31),
                    created_at=now - timedelta(days=32),
                ),
                # 4) Inactive conversations (>180d):
                # c-stale: eligible
                Conversation(
                    id="c-stale",
                    title="Stale",
                    status="active",
                    preferred_language="en",
                    created_at=now - timedelta(days=200),
                ),
                # c-active-handoff: protected by open handoff
                Conversation(
                    id="c-active-handoff",
                    title="Handoff",
                    status="active",
                    preferred_language="en",
                    created_at=now - timedelta(days=200),
                ),
                HandoffRequest(
                    id="h-open",
                    conversation_id="c-active-handoff",
                    reason="human_requested",
                    status="open",
                ),
                # c-active-lead: protected by qualified lead
                Conversation(
                    id="c-active-lead",
                    title="Qualified",
                    status="active",
                    preferred_language="en",
                    created_at=now - timedelta(days=200),
                ),
                Lead(id="l-qual", conversation_id="c-active-lead", stage="qualified"),
                # c-open-privacy: protected by unresolved privacy request
                Conversation(
                    id="c-open-privacy",
                    title="Privacy",
                    status="active",
                    preferred_language="en",
                    created_at=now - timedelta(days=200),
                ),
                PrivacyRequest(
                    id="pr-open",
                    conversation_id="c-open-privacy",
                    request_type="delete",
                    status="open",
                ),
            ]
        )
        db.commit()

        # Dry run reports counts without deleting anything
        dry = run_retention_cleanup(db, dry_run=True, now=now)
        assert dry.orphan_uploads_deleted == 1
        assert dry.expired_visitor_sessions_deleted == 1
        assert dry.expired_admin_sessions_deleted == 1
        assert dry.inactive_conversations_deleted == 1
        assert db.get(Conversation, "c-stale") is not None
        assert old_file.exists()

        # Execution deletes only eligible rows and is idempotent
        exec_res = run_retention_cleanup(db, dry_run=False, now=now)
        assert exec_res.orphan_uploads_deleted == 1
        assert exec_res.inactive_conversations_deleted == 1
        assert not old_file.exists()
        assert new_file.exists()
        assert db.get(VisitorSession, "vs-old") is None
        assert db.get(VisitorSession, "vs-grace") is not None
        assert db.get(AdminSession, "as-old") is None
        assert db.get(Conversation, "c-stale") is None
        assert db.get(Conversation, "c-active-handoff") is not None
        assert db.get(Conversation, "c-active-lead") is not None
        assert db.get(Conversation, "c-open-privacy") is not None

        # Second run is a clean no-op
        second = run_retention_cleanup(db, dry_run=False, now=now)
        assert second.orphan_uploads_deleted == 0
        assert second.expired_visitor_sessions_deleted == 0
        assert second.expired_admin_sessions_deleted == 0
        assert second.inactive_conversations_deleted == 0

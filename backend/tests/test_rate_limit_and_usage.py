"""Tests for M4.2 Rate Limiting, AI Usage Tracking, and Concurrency-Safe Spending Controls."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import threading
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.llm_adapter import (
    ImageInput,
    ModelProviderError,
    ProviderUsageTracker,
    extract_profile_facts,
    generate_reply,
    generate_reply_with_image,
)
from app.main import app
from app.models import (
    AIUsageLog,
    AdminUser,
    AuditLog,
    Conversation,
    Lead,
    Message,
    RateLimitCounter,
)
from app.rate_limit import enforce_rate_limit
from app.usage_controls import (
    AISpendingLimitError,
    complete_ai_usage,
    fail_ai_usage,
    reserve_ai_budget,
    verify_ai_available,
)

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def m42_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_api_key", "test-key")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", None)
    monkeypatch.setattr(settings, "ai_warning_threshold_pct", 85)
    monkeypatch.setattr(settings, "trusted_proxy_ips", "")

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
    yield SessionLocal
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()


def _fake_genai_client(monkeypatch, responses: list[object]):
    idx = {"i": 0}

    class FakeInteractions:
        def create(self, **kwargs):
            item = responses[min(idx["i"], len(responses) - 1)]
            idx["i"] += 1
            if isinstance(item, Exception):
                raise item
            return item

    class FakeClient:
        def __init__(self, *args, **kwargs):
            self.interactions = FakeInteractions()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.llm_adapter.genai.Client", FakeClient)


def test_rate_limits_across_endpoints_and_retry_after(m42_env, monkeypatch):
    monkeypatch.setattr(settings, "rl_conv_create_ip_limit", 2)
    monkeypatch.setattr(settings, "rl_message_session_limit", 2)
    monkeypatch.setattr(settings, "rl_message_ip_limit", 10)
    monkeypatch.setattr(settings, "rl_attachment_session_limit", 1)
    monkeypatch.setattr(settings, "rl_handoff_session_limit", 1)
    monkeypatch.setattr(settings, "rl_handoff_ip_limit", 1)
    monkeypatch.setattr(settings, "rl_session_auth_limit", 1)
    monkeypatch.setattr(settings, "rl_admin_login_ip_limit", 2)
    monkeypatch.setattr("app.main.generate_reply", lambda *a, **kw: "Hi there!")

    with TestClient(app) as client:
        c1 = client.post("/api/conversations", json={})
        assert c1.status_code == 200
        conv_id = c1.json()["id"]
        assert client.post("/api/conversations", json={}).status_code == 200
        # 3rd conversation create from same IP -> 429 + Retry-After
        c3 = client.post("/api/conversations", json={})
        assert c3.status_code == 429
        assert int(c3.headers["Retry-After"]) >= 1

        # Messages per-session limit
        for i in range(2):
            assert (
                client.post(
                    f"/api/conversations/{conv_id}/messages",
                    json={"client_message_id": f"m-{i}", "content": "hello"},
                ).status_code
                == 200
            )
        m3 = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "m-3", "content": "hello again"},
        )
        assert m3.status_code == 429
        assert "Retry-After" in m3.headers

        # Attachment upload limit
        assert (
            client.post(
                f"/api/conversations/{conv_id}/attachments",
                files={"file": ("a.png", VALID_PNG_BYTES, "image/png")},
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"/api/conversations/{conv_id}/attachments",
                files={"file": ("b.png", VALID_PNG_BYTES, "image/png")},
            ).status_code
            == 429
        )

        # Handoff limit
        assert (
            client.post(
                f"/api/conversations/{conv_id}/handoff",
                json={
                    "reason": "human_requested",
                    "contact_email": "a@b.com",
                    "follow_up_consent": True,
                    "policy_version": "privacy_policy_v1",
                },
            ).status_code
            == 200
        )
        assert (
            client.post(
                f"/api/conversations/{conv_id}/handoff",
                json={
                    "reason": "human_requested",
                    "contact_email": "a@b.com",
                    "follow_up_consent": True,
                    "policy_version": "privacy_policy_v1",
                },
            ).status_code
            == 429
        )

        # Session rotate limit
        assert client.post("/api/visitor/session/rotate").status_code == 200
        assert client.post("/api/visitor/session/rotate").status_code == 429

    # Admin login IP rate limit
    with TestClient(app) as admin_client:
        for _ in range(2):
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "wrong"},
            )
        blocked_login = admin_client.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        assert blocked_login.status_code == 429


def test_trusted_vs_untrusted_forwarded_ip_headers(m42_env, monkeypatch):
    monkeypatch.setattr(settings, "rl_conv_create_ip_limit", 1)

    # Untrusted peer: spoofed X-Forwarded-For must be ignored
    with TestClient(app) as client:
        assert (
            client.post(
                "/api/conversations",
                json={},
                headers={"X-Forwarded-For": "1.1.1.1"},
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/conversations",
                json={},
                headers={"X-Forwarded-For": "2.2.2.2"},
            ).status_code
            == 429
        )

    # Trusted proxy: X-Forwarded-For separates distinct clients
    monkeypatch.setattr(settings, "trusted_proxy_ips", "testclient")
    with TestClient(app) as client:
        assert (
            client.post(
                "/api/conversations",
                json={},
                headers={"X-Forwarded-For": "10.20.30.40"},
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/conversations",
                json={},
                headers={"X-Forwarded-For": "10.20.30.41"},
            ).status_code
            == 200
        )


def test_ai_usage_records_extraction_reply_vision_repair_and_missing_metadata(m42_env, monkeypatch):
    SessionLocal = m42_env

    # 1) Text + repair retry + extraction + vision + missing usage metadata
    responses = [
        SimpleNamespace(
            output_text='{"business_type": {"value": "Cafe", "evidence_quote": "cafe"}}',
            usage=SimpleNamespace(total_input_tokens=100, total_output_tokens=50, total_tokens=150),
        ),
        # First reply repeats earlier assistant message -> triggers repair_reply
        SimpleNamespace(
            output_text='{"content": "What do you sell?"}',
            usage=SimpleNamespace(total_input_tokens=200, total_output_tokens=20, total_tokens=220),
        ),
        SimpleNamespace(
            output_text='{"content": "Got it, a cafe! Are you looking for online ordering?"}',
            usage=SimpleNamespace(total_input_tokens=250, total_output_tokens=40, total_tokens=290),
        ),
        # Vision reply with missing usage metadata -> never invented!
        SimpleNamespace(
            output_text='{"content": "Nice menu!", "visual_summary": "Cafe menu screenshot"}',
            usage=None,
        ),
    ]
    _fake_genai_client(monkeypatch, responses)

    with SessionLocal() as db:
        tracker = ProviderUsageTracker(
            db=db, conversation_id=None, visitor_session_id=None, remaining_calls=5
        )
        extract_profile_facts([("user", "I run a cafe")], usage_tracker=tracker)
        generate_reply(
            [("assistant", "What do you sell?"), ("user", "Coffee")],
            usage_tracker=tracker,
        )
        generate_reply_with_image(
            [("user", "Here is my menu")],
            image=ImageInput(data=VALID_PNG_BYTES, mime_type="image/png"),
            usage_tracker=tracker,
        )

        logs = list(db.scalars(select(AIUsageLog).order_by(AIUsageLog.created_at.asc())).all())
        assert [l.operation for l in logs] == [
            "extract_facts",
            "generate_reply",
            "repair_reply",
            "vision_reply",
        ]
        # Verify exact cost calculation: (100 * 0.10 + 50 * 0.40) / 1_000_000 = 0.00003
        assert float(logs[0].estimated_cost_usd) == pytest.approx(0.00003)
        assert logs[0].reserved_cost_usd == 0
        # Missing usage metadata -> token counts stay None (never fabricated),
        # conservative reserved cost is retained, and call is flagged for admin review.
        assert logs[3].input_tokens is None
        assert logs[3].output_tokens is None
        assert logs[3].error_code == "usage_metadata_missing"
        assert float(logs[3].estimated_cost_usd) > 0
        assert logs[3].reserved_cost_usd == 0


def test_spending_protection_caps_missing_pricing_pause_failure_and_lease_recovery(m42_env, monkeypatch):
    SessionLocal = m42_env

    # 1) Missing pricing fails closed (503) when spending protection enabled
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", None)
    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "no-price-1", "content": "Hello"},
        )
        assert res.status_code == 503
        # User message is still preserved!
        assert len(client.get(f"/api/conversations/{conv_id}").json()["messages"]) == 1

    # Restore pricing; test emergency pause + admin RBAC
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    with TestClient(app) as admin_client:
        # Operator can read summary, cannot modify settings
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
            ).status_code
            == 200
        )
        assert admin_client.get("/api/admin/ai-usage/summary").status_code == 200
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings", json={"paused": True}
            ).status_code
            == 403
        )

        # Admin enables emergency pause -> audited
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )
        pause_res = admin_client.patch(
            "/api/admin/ai-usage/settings",
            json={"paused": True, "daily_cap_usd": 0.0001},
        )
        assert pause_res.status_code == 200
        assert pause_res.json()["paused"] is True

    with TestClient(app) as visitor:
        c2 = visitor.post("/api/conversations", json={}).json()["id"]
        paused_msg = visitor.post(
            f"/api/conversations/{c2}/messages",
            json={"client_message_id": "paused-1", "content": "Are you there?"},
        )
        assert paused_msg.status_code == 503
        assert "paused" in paused_msg.json()["detail"]["message"].lower()
        # Handoff still works while AI is paused!
        assert (
            visitor.post(
                f"/api/conversations/{c2}/handoff",
                json={
                    "reason": "human_requested",
                    "contact_email": "ok@example.com",
                    "follow_up_consent": True,
                    "policy_version": "privacy_policy_v1",
                },
            ).status_code
            == 200
        )

    # Provider timeout releases reservation
    _fake_genai_client(monkeypatch, [TimeoutError("timed out")])
    with SessionLocal() as db:
        # Unpause and set high cap
        with TestClient(app) as admin_client:
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            )
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"paused": False, "daily_cap_usd": 10.0},
            )

        tracker = ProviderUsageTracker(
            db=db, conversation_id=None, visitor_session_id=None, remaining_calls=3
        )
        with pytest.raises(ModelProviderError):
            generate_reply([("user", "timeout test")], usage_tracker=tracker)
        failed_row = db.scalar(select(AIUsageLog))
        assert failed_row.status == "failed"
        assert failed_row.reserved_cost_usd == 0

        # Lease recovery: expired lease is reconciled, active lease is preserved
        now = datetime.now(timezone.utc)
        db.add_all(
            [
                AIUsageLog(
                    id="stale-lease",
                    operation="generate_reply",
                    provider="google",
                    model="gemini",
                    status="pending",
                    reserved_cost_usd=Decimal("0.500000"),
                    lease_expires_at=now - timedelta(seconds=10),
                ),
                AIUsageLog(
                    id="active-lease",
                    operation="generate_reply",
                    provider="google",
                    model="gemini",
                    status="pending",
                    reserved_cost_usd=Decimal("0.250000"),
                    lease_expires_at=now + timedelta(seconds=60),
                ),
            ]
        )
        db.commit()

        reserve_ai_budget(
            db,
            conversation_id=None,
            visitor_session_id=None,
            operation="generate_reply",
            estimated_input_tokens=100,
            max_output_tokens=100,
        )
        stale = db.get(AIUsageLog, "stale-lease")
        active = db.get(AIUsageLog, "active-lease")
        assert stale.status == "failed"
        assert stale.error_code == "lease_expired"
        assert active.status == "pending"


def test_concurrent_budget_reservations_cannot_overspend(tmp_path, monkeypatch):
    """Exercise concurrent DB transactions racing against a tight daily cap."""
    db_file = tmp_path / "concurrent_budget.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    Base.metadata.create_all(bind=engine)
    SessionMaker = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.50)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 10.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 100.0)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 100.0)

    # Each reservation for 2000 input + 2000 output tokens at $100/1M = $0.40.
    # Against a $0.50 cap, only 1 of 3 concurrent threads may succeed!
    barrier = threading.Barrier(3)
    results: list[str] = []
    lock = threading.Lock()

    def worker(idx: int):
        barrier.wait()
        with SessionMaker() as db:
            try:
                reserve_ai_budget(
                    db,
                    conversation_id=None,
                    visitor_session_id=None,
                    operation="generate_reply",
                    estimated_input_tokens=2000,
                    max_output_tokens=2000,
                )
                with lock:
                    results.append("ok")
            except AISpendingLimitError:
                with lock:
                    results.append("blocked")

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(worker, range(3)))

    assert results.count("ok") == 1
    assert results.count("blocked") == 2
    engine.dispose()


def test_db_failure_in_usage_controls_fails_closed(m42_env, monkeypatch):
    def broken_verify(*args, **kwargs):
        raise OperationalError("SELECT 1", {}, Exception("db down"))

    monkeypatch.setattr("app.main.verify_ai_available", broken_verify)
    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "dbfail-1", "content": "hi"},
        )
        assert res.status_code == 503


def _make_file_sqlite_sessionmaker(tmp_path, name: str):
    db_file = tmp_path / name
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    Base.metadata.create_all(bind=engine)
    return engine, sessionmaker(autocommit=False, autoflush=False, bind=engine)


def test_rate_limit_counter_persists_when_downstream_fails(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "rl_persist.db")
    try:
        with SessionMaker() as db:
            enforce_rate_limit(
                db,
                endpoint="messages_send",
                scope_type="session",
                scope_id="sess-downstream-fail",
                limit=5,
                window_seconds=600,
            )
            # Simulate downstream failure rolling back the caller's session.
            db.add(Conversation(id="rolled-back-conv", title="Will rollback"))
            db.rollback()

        with SessionMaker() as observer:
            counters = observer.scalars(select(RateLimitCounter)).all()
            assert len(counters) == 1
            assert counters[0].hit_count == 1
            assert observer.get(Conversation, "rolled-back-conv") is None
    finally:
        engine.dispose()


def test_rate_limit_does_not_commit_unrelated_caller_session_changes(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "rl_isolated.db")
    try:
        with SessionMaker() as db:
            pending_conv = Conversation(id="uncommitted-rl-conv", title="Pending")
            db.add(pending_conv)

            enforce_rate_limit(
                db,
                endpoint="messages_send",
                scope_type="ip",
                scope_id="198.51.100.10",
                limit=5,
                window_seconds=600,
            )

            assert pending_conv in db.new
            with SessionMaker() as observer:
                assert observer.get(Conversation, "uncommitted-rl-conv") is None
                counters = observer.scalars(select(RateLimitCounter)).all()
                assert len(counters) == 1
                assert counters[0].hit_count == 1

            db.rollback()
    finally:
        engine.dispose()


def test_ai_budget_reservation_does_not_commit_unrelated_caller_session_changes(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)

    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "budget_commit_iso.db")
    try:
        with SessionMaker() as db:
            pending_conv = Conversation(id="uncommitted-budget-conv", title="Pending")
            db.add(pending_conv)

            usage_id, _ = reserve_ai_budget(
                db,
                conversation_id=None,
                visitor_session_id=None,
                operation="generate_reply",
                estimated_input_tokens=500,
                max_output_tokens=200,
            )

            assert pending_conv in db.new
            with SessionMaker() as observer:
                assert observer.get(Conversation, "uncommitted-budget-conv") is None
                usage_row = observer.get(AIUsageLog, usage_id)
                assert usage_row is not None
                assert usage_row.status == "pending"

            db.rollback()

        with SessionMaker() as observer:
            assert observer.get(Conversation, "uncommitted-budget-conv") is None
            assert observer.get(AIUsageLog, usage_id) is not None
    finally:
        engine.dispose()


def test_ai_budget_rejection_does_not_roll_back_unrelated_caller_session_changes(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.000001)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 10.0)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 10.0)

    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "budget_reject_iso.db")
    try:
        with SessionMaker() as db:
            staged_conv = Conversation(id="staged-before-reject", title="Must survive")
            db.add(staged_conv)

            with pytest.raises(AISpendingLimitError):
                reserve_ai_budget(
                    db,
                    conversation_id=None,
                    visitor_session_id=None,
                    operation="generate_reply",
                    estimated_input_tokens=1000,
                    max_output_tokens=500,
                )

            # Rejection inside isolated_session must NOT have rolled back caller's session.
            assert staged_conv in db.new
            db.commit()

        with SessionMaker() as observer:
            assert observer.get(Conversation, "staged-before-reject") is not None
    finally:
        engine.dispose()


def test_verify_ai_available_ends_transaction_and_persists_reconciliation_on_success(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)

    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "verify_tx_end.db")
    try:
        with SessionMaker() as seed_db:
            seed_db.add(
                AIUsageLog(
                    id="expired-before-verify",
                    operation="generate_reply",
                    provider="google",
                    model="gemini",
                    status="pending",
                    reserved_cost_usd=Decimal("0.500000"),
                    lease_expires_at=datetime.now(timezone.utc) - timedelta(seconds=30),
                )
            )
            seed_db.commit()

        with SessionMaker() as db:
            snapshot = verify_ai_available(db)
            assert snapshot.paused is False
            assert snapshot.pricing.configured is True
            # Caller session never started or leaked a transaction.
            assert db.in_transaction() is False

            # A separate session immediately observes the reconciled lease, proving
            # verify_ai_available committed and closed its isolated transaction.
            with SessionMaker() as observer:
                reconciled = observer.get(AIUsageLog, "expired-before-verify")
                assert reconciled is not None
                assert reconciled.status == "failed"
                assert reconciled.error_code == "lease_expired"
                assert reconciled.reserved_cost_usd == 0
    finally:
        engine.dispose()


def test_ai_usage_completion_and_failure_persist_independently_of_caller_rollback(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)

    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "usage_complete_fail.db")
    try:
        with SessionMaker() as db:
            ok_id, pricing = reserve_ai_budget(
                db,
                conversation_id=None,
                visitor_session_id=None,
                operation="generate_reply",
                estimated_input_tokens=300,
                max_output_tokens=150,
            )
            fail_id, _ = reserve_ai_budget(
                db,
                conversation_id=None,
                visitor_session_id=None,
                operation="extract_facts",
                estimated_input_tokens=200,
                max_output_tokens=100,
            )

            db.add(Conversation(id="caller-rollback-only", title="Discard"))
            complete_ai_usage(
                db,
                ok_id,
                pricing=pricing,
                input_tokens=250,
                output_tokens=120,
                total_tokens=370,
                latency_ms=42,
            )
            fail_ai_usage(
                db,
                fail_id,
                error_code="TimeoutError",
                latency_ms=99,
            )
            db.rollback()

        with SessionMaker() as observer:
            ok_row = observer.get(AIUsageLog, ok_id)
            fail_row = observer.get(AIUsageLog, fail_id)
            assert ok_row is not None and ok_row.status == "completed"
            assert ok_row.input_tokens == 250
            assert ok_row.output_tokens == 120
            assert ok_row.reserved_cost_usd == 0
            assert float(ok_row.estimated_cost_usd) > 0

            assert fail_row is not None and fail_row.status == "failed"
            assert fail_row.error_code == "TimeoutError"
            assert fail_row.reserved_cost_usd == 0

            assert observer.get(Conversation, "caller-rollback-only") is None
    finally:
        engine.dispose()


def test_staticpool_override_preserves_404_before_429_and_lead_persistence(
    m42_env, monkeypatch
):
    """Verify StaticPool test-engine override works with isolated_session and send_message ordering."""
    SessionLocal = m42_env
    monkeypatch.setattr(settings, "rl_message_session_limit", 1)
    monkeypatch.setattr(settings, "rl_message_ip_limit", 10)

    # First call (extract_facts) succeeds; second call (generate_reply) hits spending cap.
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.0005)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)

    _fake_genai_client(
        monkeypatch,
        [
            SimpleNamespace(
                output_text='{"business_type": {"value": "Bakery", "evidence_quote": "I run a bakery"}}',
                usage=SimpleNamespace(total_input_tokens=200, total_output_tokens=50, total_tokens=250),
            ),
        ],
    )

    with TestClient(app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]

        # 1) Unknown conversation returns 404 BEFORE consuming the 1-message rate limit.
        missing = client.post(
            "/api/conversations/nonexistent-conv/messages",
            json={"client_message_id": "missing-1", "content": "Hello"},
        )
        assert missing.status_code == 404

        # 2) Real conversation is NOT rate-limited yet; extraction succeeds, lead persists,
        #    and even if reply hits a cap (503) or succeeds, user message & lead remain saved.
        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.0004)
        res = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "sp-msg-1", "content": "I run a bakery"},
        )
        assert res.status_code == 503

        # 3) Second message on same session now hits 429 (limit=1).
        rl_res = client.post(
            f"/api/conversations/{conv_id}/messages",
            json={"client_message_id": "sp-msg-2", "content": "Second try"},
        )
        assert rl_res.status_code == 429
        assert "Retry-After" in rl_res.headers

    with SessionLocal() as db:
        lead = db.scalar(select(Lead).where(Lead.conversation_id == conv_id))
        assert lead is not None
        messages = db.scalars(select(Message).where(Message.conversation_id == conv_id)).all()
        assert len(messages) == 1
        assert messages[0].id == "sp-msg-1"


def test_config_validation_for_conversation_cap_and_warning_threshold():
    from pydantic import ValidationError
    from app.config import Settings

    default_cfg = Settings(_env_file=None)
    assert default_cfg.ai_per_conversation_cap_usd is None
    assert default_cfg.ai_warning_threshold_pct == 85

    valid_cfg = Settings(
        _env_file=None,
        ai_per_conversation_cap_usd="1.25",
        ai_warning_threshold_pct="1",
    )
    assert valid_cfg.ai_per_conversation_cap_usd == pytest.approx(1.25)
    assert valid_cfg.ai_warning_threshold_pct == 1

    zero_and_hundred = Settings(
        _env_file=None,
        ai_per_conversation_cap_usd=0.0,
        ai_warning_threshold_pct=100,
    )
    assert zero_and_hundred.ai_per_conversation_cap_usd == 0.0
    assert zero_and_hundred.ai_warning_threshold_pct == 100

    blank_cap = Settings(_env_file=None, ai_per_conversation_cap_usd="   ")
    assert blank_cap.ai_per_conversation_cap_usd is None

    for bad_cap in (-0.01, -5, True, False, float("nan"), float("inf"), float("-inf"), "abc", "nan", "inf"):
        with pytest.raises(ValidationError):
            Settings(_env_file=None, ai_per_conversation_cap_usd=bad_cap)

    for bad_pct in (0, 101, -1, True, False, 85.5, "85.5", float("nan"), float("inf"), "", "   ", "abc"):
        with pytest.raises(ValidationError):
            Settings(_env_file=None, ai_warning_threshold_pct=bad_pct)


def test_spending_settings_precedence_protection_toggle_and_emergency_pause_independence(
    m42_env, monkeypatch
):
    from app.models import AppSetting, PromptVersion
    from app.prompts_manager import PromptLifecycleError, run_optional_live_prompt_test
    from app.usage_controls import (
        AIPricingUnconfiguredError,
        AISpendingPausedError,
        KEY_PER_CONVERSATION_CAP,
        KEY_SPENDING_PAUSED,
        KEY_SPENDING_PROTECTION,
        KEY_WARNING_THRESHOLD_PCT,
        get_spending_settings,
    )

    SessionLocal = m42_env

    # 1) Environment fallback when DB settings are absent
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", False)
    monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 1.75)
    monkeypatch.setattr(settings, "ai_warning_threshold_pct", 72)

    with SessionLocal() as db:
        snap = get_spending_settings(db)
        assert snap.spending_protection_enabled is False
        assert snap.per_conversation_cap_usd == pytest.approx(1.75)
        assert snap.warning_threshold_pct == 72

        # 2) Database settings override environment defaults (including "none" clearing env cap)
        db.add_all(
            [
                AppSetting(key=KEY_SPENDING_PROTECTION, value="true"),
                AppSetting(key=KEY_PER_CONVERSATION_CAP, value="none"),
                AppSetting(key=KEY_WARNING_THRESHOLD_PCT, value="90"),
            ]
        )
        db.commit()

        snap_db = get_spending_settings(db)
        assert snap_db.spending_protection_enabled is True
        assert snap_db.per_conversation_cap_usd is None
        assert snap_db.warning_threshold_pct == 90

        # Numeric DB conversation cap overrides env default
        db.get(AppSetting, KEY_PER_CONVERSATION_CAP).value = "0.45"
        db.commit()
        assert get_spending_settings(db).per_conversation_cap_usd == pytest.approx(0.45)

        # 3) DB protection enabled fails closed when pricing is unconfigured (even though env is False)
        monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", None)
        with pytest.raises(AIPricingUnconfiguredError):
            verify_ai_available(db)

        # 4) DB protection disabled allows calls without pricing/caps, even when env is True
        monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
        db.get(AppSetting, KEY_SPENDING_PROTECTION).value = "false"
        db.get(AppSetting, KEY_PER_CONVERSATION_CAP).value = "0.0"
        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.0)
        monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 0.0)
        db.commit()

        snap_disabled = verify_ai_available(db, conversation_id="any-conv")
        assert snap_disabled.spending_protection_enabled is False
        usage_id, _ = reserve_ai_budget(
            db,
            conversation_id=None,
            visitor_session_id=None,
            operation="generate_reply",
            estimated_input_tokens=1000,
            max_output_tokens=500,
        )
        assert usage_id

        # Prompt live test also honors DB-disabled spending protection
        _fake_genai_client(
            monkeypatch,
            [
                SimpleNamespace(
                    output_text='{"content": "Bakery websites start after discovery."}',
                    usage=SimpleNamespace(
                        total_input_tokens=50, total_output_tokens=20, total_tokens=70
                    ),
                )
            ],
        )
        pv = PromptVersion(
            id="pv-test-1",
            style_key="human",
            version=1,
            title="Test",
            tone_instruction="Be consultative.",
            language_auto="Auto",
            language_en="English",
            language_bn="Bangla",
            status="draft",
        )
        db.add(pv)
        db.commit()
        prompt_res = run_optional_live_prompt_test(db, pv)
        assert prompt_res["passed"] is True

        # 5) Emergency pause MUST remain enforced even when spending protection is disabled!
        db.add(AppSetting(key=KEY_SPENDING_PAUSED, value="true"))
        db.commit()

        with pytest.raises(AISpendingPausedError):
            verify_ai_available(db, conversation_id="any-conv")
        with pytest.raises(AISpendingPausedError):
            reserve_ai_budget(
                db,
                conversation_id=None,
                visitor_session_id=None,
                operation="generate_reply",
                estimated_input_tokens=10,
                max_output_tokens=10,
            )
        with pytest.raises(PromptLifecycleError) as exc_info:
            run_optional_live_prompt_test(db, pv)
        assert exc_info.value.status_code == 503
        assert "paused" in str(exc_info.value).lower()


def test_per_conversation_cap_completed_pending_isolation_and_disabled_none(
    m42_env, monkeypatch
):
    from app.models import AppSetting
    from app.usage_controls import KEY_PER_CONVERSATION_CAP

    SessionLocal = m42_env
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 100.0)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 100.0)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 500.0)

    with SessionLocal() as db:
        db.add_all(
            [
                Conversation(id="conv-cap-a", title="A"),
                Conversation(id="conv-cap-b", title="B"),
                AppSetting(key=KEY_PER_CONVERSATION_CAP, value="0.50"),
            ]
        )
        db.commit()

        # 1) First reservation on conv-cap-a: 1500 in + 1500 out @ $100/1M = $0.30 reserved
        u1, pricing = reserve_ai_budget(
            db,
            conversation_id="conv-cap-a",
            visitor_session_id="sess-shared",
            operation="generate_reply",
            estimated_input_tokens=1500,
            max_output_tokens=1500,
        )

        # 2) Pending reservation counts toward cap: another $0.30 ($0.60 > $0.50) is blocked!
        with pytest.raises(AISpendingLimitError) as exc_pending:
            reserve_ai_budget(
                db,
                conversation_id="conv-cap-a",
                visitor_session_id="sess-shared",
                operation="generate_reply",
                estimated_input_tokens=1500,
                max_output_tokens=1500,
            )
        assert exc_pending.value.scope == "conversation"

        # 3) Different conversation ID on the SAME visitor session is completely isolated & allowed!
        u_other, _ = reserve_ai_budget(
            db,
            conversation_id="conv-cap-b",
            visitor_session_id="sess-shared",
            operation="generate_reply",
            estimated_input_tokens=2000,
            max_output_tokens=2000,
        )
        assert u_other

        # 4) Complete u1 at $0.50 actual spend -> verify_ai_available blocks conv-cap-a immediately
        complete_ai_usage(
            db,
            u1,
            pricing=pricing,
            input_tokens=2500,
            output_tokens=2500,
            total_tokens=5000,
            latency_ms=25,
        )
        with pytest.raises(AISpendingLimitError) as exc_completed:
            verify_ai_available(
                db,
                visitor_session_id="sess-shared",
                conversation_id="conv-cap-a",
            )
        assert exc_completed.value.scope == "conversation"
        # conv-cap-b (at $0.40 pending < $0.50) still passes verify_ai_available
        assert (
            verify_ai_available(
                db,
                visitor_session_id="sess-shared",
                conversation_id="conv-cap-b",
            ).per_conversation_cap_usd
            == pytest.approx(0.50)
        )

        # 5) Clearing cap to None ("none") re-allows conv-cap-a immediately
        db.get(AppSetting, KEY_PER_CONVERSATION_CAP).value = "none"
        db.commit()
        snap_cleared = verify_ai_available(
            db,
            visitor_session_id="sess-shared",
            conversation_id="conv-cap-a",
        )
        assert snap_cleared.per_conversation_cap_usd is None
        u_after_clear, _ = reserve_ai_budget(
            db,
            conversation_id="conv-cap-a",
            visitor_session_id="sess-shared",
            operation="generate_reply",
            estimated_input_tokens=1500,
            max_output_tokens=1500,
        )
        assert u_after_clear

        # 6) Verify structured scopes for daily, monthly, and session_calls remain intact
        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.01)
        with pytest.raises(AISpendingLimitError) as exc_daily:
            verify_ai_available(db, conversation_id="conv-cap-b")
        assert exc_daily.value.scope == "daily"

        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 500.0)
        monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 0.01)
        with pytest.raises(AISpendingLimitError) as exc_monthly:
            verify_ai_available(db, conversation_id="conv-cap-b")
        assert exc_monthly.value.scope == "monthly"

        monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 500.0)
        monkeypatch.setattr(settings, "ai_max_calls_per_session_per_day", 1)
        with pytest.raises(AISpendingLimitError) as exc_sess:
            verify_ai_available(db, visitor_session_id="sess-shared")
        assert exc_sess.value.scope == "session_calls"


def test_visitor_turn_conversation_cap_saves_message_blocks_provider_and_preserves_lead(
    m42_env, monkeypatch
):
    SessionLocal = m42_env
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 500.0)

    provider_calls = {"count": 0}

    class CountingFakeInteractions:
        def create(self, **kwargs):
            provider_calls["count"] += 1
            if provider_calls["count"] == 1:
                return SimpleNamespace(
                    output_text='{"business_type": {"value": "Roastery", "evidence_quote": "roastery"}}',
                    usage=SimpleNamespace(
                        total_input_tokens=1000,
                        total_output_tokens=1000,
                        total_tokens=2000,
                    ),
                )
            return SimpleNamespace(
                output_text='{"content": "Tell me more about your roastery!"}',
                usage=SimpleNamespace(
                    total_input_tokens=200,
                    total_output_tokens=50,
                    total_tokens=250,
                ),
            )

    class CountingFakeClient:
        def __init__(self, *args, **kwargs):
            self.interactions = CountingFakeInteractions()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr("app.llm_adapter.genai.Client", CountingFakeClient)

    expected_conv_msg = (
        "This conversation has reached its automated consultation limit. "
        "Your message was saved, and you can request a callback from our team or start a new inquiry."
    )

    with TestClient(app) as client:
        conv_a = client.post("/api/conversations", json={}).json()["id"]
        conv_b = client.post("/api/conversations", json={}).json()["id"]

        # Cap allows extract_facts reservation (~$0.00025), then completed extract_facts
        # costs (1000*0.10 + 1000*0.40)/1e6 = $0.00050 >= $0.00045 cap -> generate_reply blocked!
        monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 0.00045)

        r1 = client.post(
            f"/api/conversations/{conv_a}/messages",
            json={"client_message_id": "conv-cap-m1", "content": "We run a coffee roastery"},
        )
        assert r1.status_code == 503
        assert r1.json()["detail"]["message"] == expected_conv_msg
        assert provider_calls["count"] == 1  # extract_facts ran; generate_reply was blocked!

        # Subsequent turn on conv_a is blocked pre-flight at verify_ai_available with ZERO provider calls!
        r2 = client.post(
            f"/api/conversations/{conv_a}/messages",
            json={"client_message_id": "conv-cap-m2", "content": "Can we continue here?"},
        )
        assert r2.status_code == 503
        assert r2.json()["detail"]["message"] == expected_conv_msg
        assert provider_calls["count"] == 1  # ZERO additional Gemini calls!

        # Both visitor messages on conv_a were accepted and durably saved in order
        conv_a_msgs = client.get(f"/api/conversations/{conv_a}").json()["messages"]
        assert [m["id"] for m in conv_a_msgs] == ["conv-cap-m1", "conv-cap-m2"]
        assert [m["role"] for m in conv_a_msgs] == ["user", "user"]

        # Meanwhile conv_b (new inquiry on same visitor session) works normally when given enough cap for 1 turn
        monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 0.01)
        # Re-lock conv_a by setting cap below conv_a's $0.00050 spend:
        monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 0.00050)
        # conv_a is STILL at 100% of $0.00050 -> blocked pre-flight, while conv_b ($0.00) succeeds if cap allows!
        r_a_still_blocked = client.post(
            f"/api/conversations/{conv_a}/messages",
            json={"client_message_id": "conv-cap-m3", "content": "Still capped?"},
        )
        assert r_a_still_blocked.status_code == 503
        assert r_a_still_blocked.json()["detail"]["message"] == expected_conv_msg
        assert provider_calls["count"] == 1

        # Daily cap still returns the existing global-limit callback message (not conversation-limit message)
        monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 10.0)
        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.0001)
        r_daily = client.post(
            f"/api/conversations/{conv_b}/messages",
            json={"client_message_id": "conv-b-daily", "content": "Hello from conv B"},
        )
        assert r_daily.status_code == 503
        assert "temporarily unavailable" in r_daily.json()["detail"]["message"]
        assert provider_calls["count"] == 1

    with SessionLocal() as db:
        lead = db.scalar(select(Lead).where(Lead.conversation_id == conv_a))
        assert lead is not None
        saved_a = list(
            db.scalars(
                select(Message)
                .where(Message.conversation_id == conv_a)
                .order_by(Message.sequence_no)
            ).all()
        )
        assert [m.id for m in saved_a] == ["conv-cap-m1", "conv-cap-m2", "conv-cap-m3"]
        assert all(m.processing_status == "failed" for m in saved_a)


def test_concurrent_per_conversation_reservations_cannot_overspend(tmp_path, monkeypatch):
    """Concurrent DB transactions for the same conversation_id cannot race past per_conversation_cap_usd."""
    engine, SessionMaker = _make_file_sqlite_sessionmaker(tmp_path, "conv_cap_race.db")
    try:
        with SessionMaker() as seed_db:
            seed_db.add(Conversation(id="race-conv-1", title="Concurrent Cap Test"))
            seed_db.commit()

        monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
        monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 50.0)
        monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 500.0)
        monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 0.50)
        monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 100.0)
        monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 100.0)

        # Each reservation is 2000 in + 2000 out @ $100/1M = $0.40 -> only 1 of 3 threads may succeed!
        barrier = threading.Barrier(3)
        results: list[str] = []
        scopes: list[str] = []
        lock = threading.Lock()

        def worker(_idx: int):
            barrier.wait()
            with SessionMaker() as db:
                try:
                    reserve_ai_budget(
                        db,
                        conversation_id="race-conv-1",
                        visitor_session_id=None,
                        operation="generate_reply",
                        estimated_input_tokens=2000,
                        max_output_tokens=2000,
                    )
                    with lock:
                        results.append("ok")
                except AISpendingLimitError as err:
                    with lock:
                        results.append("blocked")
                        scopes.append(err.scope)

        with ThreadPoolExecutor(max_workers=3) as pool:
            list(pool.map(worker, range(3)))

        assert results.count("ok") == 1
        assert results.count("blocked") == 2
        assert scopes == ["conversation", "conversation"]
    finally:
        engine.dispose()


def test_admin_ai_usage_summary_settings_rbac_validation_audit_and_secret_safety(
    m42_env, monkeypatch
):
    SessionLocal = m42_env
    monkeypatch.setattr(settings, "llm_api_key", "AIzaSy-secret-gemini-key-do-not-expose")
    monkeypatch.setattr(
        settings,
        "ai_credentials_encryption_key",
        "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
    )
    monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 2.50)
    monkeypatch.setattr(settings, "ai_warning_threshold_pct", 85)

    # Seed one completed usage log and one pending reservation for limit telemetry
    with SessionLocal() as db:
        now = datetime.now(timezone.utc)
        db.add(Conversation(id="conv-summary-1", title="Summary Conv"))
        db.add_all(
            [
                AIUsageLog(
                    id="sum-completed-1",
                    conversation_id="conv-summary-1",
                    operation="generate_reply",
                    provider="google",
                    model="gemini-3.1-flash-lite",
                    status="completed",
                    input_tokens=1000,
                    output_tokens=500,
                    total_tokens=1500,
                    reserved_cost_usd=Decimal("0"),
                    estimated_cost_usd=Decimal("1.500000"),
                    lease_expires_at=now + timedelta(seconds=60),
                    created_at=now,
                    completed_at=now,
                ),
                AIUsageLog(
                    id="sum-pending-1",
                    conversation_id="conv-summary-1",
                    operation="extract_facts",
                    provider="google",
                    model="gemini-3.1-flash-lite",
                    status="pending",
                    reserved_cost_usd=Decimal("0.750000"),
                    lease_expires_at=now + timedelta(seconds=60),
                    created_at=now,
                ),
            ]
        )
        db.commit()

    # 1) Unauthenticated access is rejected (401) across summary, settings PATCH, and audit-history
    with TestClient(app) as anon_client:
        assert anon_client.get("/api/admin/ai-usage/summary").status_code == 401
        assert (
            anon_client.patch(
                "/api/admin/ai-usage/settings", json={"daily_cap_usd": 10.0}
            ).status_code
            == 401
        )
        assert anon_client.get("/api/admin/ai-usage/audit-history").status_code == 401

    # 2) Operator can read extended summary (including limits/warnings), cannot modify settings or read audit-history
    with TestClient(app) as op_client:
        assert (
            op_client.post(
                "/api/admin/auth/login",
                json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
            ).status_code
            == 200
        )
        op_sum = op_client.get("/api/admin/ai-usage/summary")
        assert op_sum.status_code == 200
        body = op_sum.json()
        assert body["settings"]["spending_protection_enabled"] is True
        assert body["settings"]["paused"] is False
        assert body["settings"]["emergency_pause"] is False
        assert body["settings"]["per_conversation_cap_usd"] == pytest.approx(2.50)
        assert body["settings"]["warning_threshold_pct"] == 85
        assert body["limits"]["daily"]["used_usd"] == pytest.approx(2.25)
        assert body["limits"]["monthly"]["used_usd"] == pytest.approx(2.25)
        assert body["limits"]["per_conversation"]["max_conversation_spend_usd"] == pytest.approx(2.25)
        assert body["limits"]["per_conversation"]["max_used_pct"] == pytest.approx(90.0)
        assert body["limits"]["per_conversation"]["warning_reached"] is True
        assert body["limits"]["per_conversation"]["limit_reached"] is False

        assert (
            op_client.patch(
                "/api/admin/ai-usage/settings", json={"spending_protection_enabled": False}
            ).status_code
            == 403
        )
        assert op_client.get("/api/admin/ai-usage/audit-history").status_code == 403

    # 3) Admin updates, null-clearing, validation rejections, origin check, and audit diffs
    with TestClient(app) as admin_client:
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )

        # Untrusted Origin rejected (403) and creates no audit record
        bad_origin = admin_client.patch(
            "/api/admin/ai-usage/settings",
            json={"daily_cap_usd": 99.0},
            headers={"Origin": "https://evil.example.com"},
        )
        assert bad_origin.status_code == 403

        # Invalid payloads rejected (422) and create no audit records
        invalid_payloads = [
            {"daily_cap_usd": -1.0},
            {"monthly_cap_usd": -0.01},
            {"per_conversation_cap_usd": -0.5},
            {"daily_cap_usd": True},
            {"monthly_cap_usd": False},
            {"per_conversation_cap_usd": True},
            {"input_cost_per_1m_tokens": 0.0},
            {"output_cost_per_1m_tokens": -1.0},
            {"daily_cap_usd": "nan"},
            {"monthly_cap_usd": "inf"},
            {"per_conversation_cap_usd": "-inf"},
            {"warning_threshold_pct": 0},
            {"warning_threshold_pct": 101},
            {"warning_threshold_pct": 85.5},
            {"warning_threshold_pct": True},
            {"paused": True, "emergency_pause": False},
        ]
        for bad_payload in invalid_payloads:
            res_bad = admin_client.patch(
                "/api/admin/ai-usage/settings",
                json=bad_payload,
            )
            assert res_bad.status_code == 422, f"Expected 422 for {bad_payload}"

        # Confirm zero audit records were created by rejected attempts
        assert admin_client.get("/api/admin/ai-usage/audit-history").json()["total"] == 0

        # Admin updates all new/existing settings
        res1 = admin_client.patch(
            "/api/admin/ai-usage/settings",
            json={
                "spending_protection_enabled": False,
                "emergency_pause": True,
                "daily_cap_usd": 12.5,
                "monthly_cap_usd": 125.0,
                "per_conversation_cap_usd": 1.25,
                "warning_threshold_pct": 70,
                "input_cost_per_1m_tokens": 0.20,
                "output_cost_per_1m_tokens": 0.80,
            },
        )
        assert res1.status_code == 200
        d1 = res1.json()
        assert d1["spending_protection_enabled"] is False
        assert d1["paused"] is True
        assert d1["emergency_pause"] is True
        assert d1["daily_cap_usd"] == pytest.approx(12.5)
        assert d1["monthly_cap_usd"] == pytest.approx(125.0)
        assert d1["per_conversation_cap_usd"] == pytest.approx(1.25)
        assert d1["warning_threshold_pct"] == 70
        assert d1["input_cost_per_1m_tokens"] == pytest.approx(0.20)
        assert d1["output_cost_per_1m_tokens"] == pytest.approx(0.80)

        # Admin clears per_conversation_cap_usd with null -> overrides env default (2.50) to None!
        res2 = admin_client.patch(
            "/api/admin/ai-usage/settings",
            json={
                "per_conversation_cap_usd": None,
                "spending_protection_enabled": True,
                "paused": False,
            },
        )
        assert res2.status_code == 200
        d2 = res2.json()
        assert d2["per_conversation_cap_usd"] is None
        assert d2["spending_protection_enabled"] is True
        assert d2["paused"] is False

        # Extended summary reflects updated DB settings & warning threshold (70%)
        summary_after = admin_client.get("/api/admin/ai-usage/summary").json()
        assert summary_after["settings"]["per_conversation_cap_usd"] is None
        assert summary_after["settings"]["warning_threshold_pct"] == 70
        assert summary_after["limits"]["daily"]["cap_usd"] == pytest.approx(12.5)

        # Audit history returns only ai_usage.settings_update events with previous/new values
        history = admin_client.get("/api/admin/ai-usage/audit-history")
        assert history.status_code == 200
        hist_body = history.json()
        # 2 PATCH updates + 1 admin login in audit_logs, but audit-history returns ONLY the 2 spending updates!
        assert hist_body["total"] == 2
        assert all(item["action"] == "ai_usage.settings_update" for item in hist_body["items"])

        latest_changes = hist_body["items"][0]["metadata"]["changes"]
        assert latest_changes["per_conversation_cap_usd"] == {"previous": 1.25, "new": None}
        assert latest_changes["spending_protection_enabled"] == {"previous": False, "new": True}
        assert latest_changes["paused"] == {"previous": True, "new": False}
        assert "daily_cap_usd" not in latest_changes  # unchanged fields omitted

        first_changes = hist_body["items"][1]["metadata"]["changes"]
        assert first_changes["per_conversation_cap_usd"] == {"previous": 2.50, "new": 1.25}
        assert first_changes["warning_threshold_pct"] == {"previous": 85, "new": 70}
        assert first_changes["spending_protection_enabled"] == {"previous": True, "new": False}
        assert first_changes["paused"] == {"previous": False, "new": True}

        # Filtered /api/admin/audit-logs also supports action & entity_id filters
        filtered = admin_client.get(
            "/api/admin/audit-logs?action=ai_usage.settings_update&entity_id=ai_usage"
        )
        assert filtered.status_code == 200
        assert filtered.json()["total"] == 2

        # Secret safety: no response or audit record exposes API keys or encryption keys
        combined_text = (
            op_sum.text + res1.text + res2.text + history.text + filtered.text
        )
        assert "AIzaSy-secret-gemini-key" not in combined_text
        assert "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=" not in combined_text


def test_admin_ai_usage_settings_update_rolls_back_atomically_on_audit_failure(
    m42_env, monkeypatch
):
    from app.models import AppSetting
    from app.usage_controls import (
        KEY_DAILY_CAP,
        KEY_PER_CONVERSATION_CAP,
        KEY_SPENDING_PROTECTION,
        get_spending_settings,
    )

    SessionLocal = m42_env

    with TestClient(app, raise_server_exceptions=False) as admin_client:
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )

        # Simulate record_audit_event failing after settings rows were flushed
        def broken_audit(*args, **kwargs):
            raise RuntimeError("simulated audit persistence failure")

        with monkeypatch.context() as mp:
            mp.setattr("app.admin_routes.record_audit_event", broken_audit)
            res = admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={
                    "spending_protection_enabled": False,
                    "daily_cap_usd": 999.0,
                    "per_conversation_cap_usd": 4.25,
                },
            )
            assert res.status_code == 500

    # Verify zero partial settings or audit logs persisted
    with SessionLocal() as db:
        snap = get_spending_settings(db)
        assert snap.spending_protection_enabled is True
        assert snap.daily_cap_usd == pytest.approx(5.0)
        assert snap.per_conversation_cap_usd is None
        assert db.get(AppSetting, KEY_SPENDING_PROTECTION) is None
        assert db.get(AppSetting, KEY_DAILY_CAP) is None
        assert db.get(AppSetting, KEY_PER_CONVERSATION_CAP) is None
        audit_updates = list(
            db.scalars(
                select(AuditLog).where(AuditLog.action == "ai_usage.settings_update")
            ).all()
        )
        assert audit_updates == []
        # Budget guard lock is released and usable
        verified = verify_ai_available(db)
        assert verified.daily_cap_usd == pytest.approx(5.0)


def test_admin_ai_usage_settings_noop_and_empty_updates_write_no_audit_log(
    m42_env,
):
    with TestClient(app) as admin_client:
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )

        # 1) Empty payload -> 200, writes zero audit events
        empty_res = admin_client.patch("/api/admin/ai-usage/settings", json={})
        assert empty_res.status_code == 200
        assert admin_client.get("/api/admin/ai-usage/audit-history").json()["total"] == 0

        # 2) Unchanged effective values -> 200, writes zero audit events
        unchanged_res = admin_client.patch(
            "/api/admin/ai-usage/settings",
            json={
                "paused": False,
                "spending_protection_enabled": True,
                "daily_cap_usd": 5.0,
                "monthly_cap_usd": 50.0,
                "per_conversation_cap_usd": None,
                "warning_threshold_pct": 85,
            },
        )
        assert unchanged_res.status_code == 200
        assert admin_client.get("/api/admin/ai-usage/audit-history").json()["total"] == 0

        # 3) Real change followed by repeating same change -> exactly 1 audit event
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"daily_cap_usd": 12.0},
            ).status_code
            == 200
        )
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"daily_cap_usd": 12.0},
            ).status_code
            == 200
        )
        history = admin_client.get("/api/admin/ai-usage/audit-history").json()
        assert history["total"] == 1
        assert history["items"][0]["metadata"]["changes"] == {
            "daily_cap_usd": {"previous": 5.0, "new": 12.0}
        }


def test_admin_ai_usage_audit_history_pagination_and_bounds(m42_env):
    SessionLocal = m42_env
    base_time = datetime(2026, 5, 1, 12, 0, 0, tzinfo=timezone.utc)

    with SessionLocal() as db:
        # Seed 3 relevant ai_usage.settings_update events and 2 unrelated audit events
        db.add_all(
            [
                AuditLog(
                    id="audit-unrelated-1",
                    actor_user_id="admin-1",
                    action="admin.login",
                    entity_type="admin_user",
                    entity_id="admin-1",
                    metadata_json={"ip": "127.0.0.1"},
                    created_at=base_time + timedelta(minutes=10),
                ),
                AuditLog(
                    id="audit-unrelated-2",
                    actor_user_id="admin-1",
                    action="ai_usage.settings_update",
                    entity_type="app_settings",
                    entity_id="other_entity",
                    metadata_json={"changes": {}},
                    created_at=base_time + timedelta(minutes=11),
                ),
                AuditLog(
                    id="audit-spend-1",
                    actor_user_id="admin-1",
                    action="ai_usage.settings_update",
                    entity_type="app_settings",
                    entity_id="ai_usage",
                    metadata_json={"changes": {"daily_cap_usd": {"previous": 5.0, "new": 6.0}}},
                    created_at=base_time + timedelta(minutes=1),
                ),
                AuditLog(
                    id="audit-spend-2",
                    actor_user_id="admin-1",
                    action="ai_usage.settings_update",
                    entity_type="app_settings",
                    entity_id="ai_usage",
                    metadata_json={"changes": {"daily_cap_usd": {"previous": 6.0, "new": 7.0}}},
                    created_at=base_time + timedelta(minutes=2),
                ),
                AuditLog(
                    id="audit-spend-3",
                    actor_user_id="admin-1",
                    action="ai_usage.settings_update",
                    entity_type="app_settings",
                    entity_id="ai_usage",
                    metadata_json={"changes": {"daily_cap_usd": {"previous": 7.0, "new": 8.0}}},
                    created_at=base_time + timedelta(minutes=3),
                ),
            ]
        )
        db.commit()

    with TestClient(app) as admin_client:
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )

        # Default limit=20, newest-first, only relevant events
        default_res = admin_client.get("/api/admin/ai-usage/audit-history")
        assert default_res.status_code == 200
        default_body = default_res.json()
        assert default_body["limit"] == 20
        assert default_body["offset"] == 0
        assert default_body["total"] == 3
        assert [item["id"] for item in default_body["items"]] == [
            "audit-spend-3",
            "audit-spend-2",
            "audit-spend-1",
        ]

        # Explicit limit & offset
        page_res = admin_client.get(
            "/api/admin/ai-usage/audit-history?limit=1&offset=1"
        )
        assert page_res.status_code == 200
        page_body = page_res.json()
        assert page_body["limit"] == 1
        assert page_body["offset"] == 1
        assert page_body["total"] == 3
        assert [item["id"] for item in page_body["items"]] == ["audit-spend-2"]

        # Out-of-bounds pagination parameters rejected with 422
        assert admin_client.get("/api/admin/ai-usage/audit-history?limit=0").status_code == 422
        assert admin_client.get("/api/admin/ai-usage/audit-history?limit=101").status_code == 422
        assert admin_client.get("/api/admin/ai-usage/audit-history?offset=-1").status_code == 422


def test_admin_ai_usage_summary_edge_cases_and_lifetime_conversation_spend(
    m42_env, monkeypatch
):
    from app.models import AppSetting
    from app.usage_controls import (
        KEY_DAILY_CAP,
        KEY_MONTHLY_CAP,
        KEY_PER_CONVERSATION_CAP,
        KEY_SPENDING_PROTECTION,
    )

    SessionLocal = m42_env
    now = datetime.now(timezone.utc)
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    prev_month_ts = month_start - timedelta(days=2)

    with SessionLocal() as db:
        db.add_all(
            [
                Conversation(id="conv-cross-month", title="Cross-Month Conv"),
                Conversation(id="conv-prev-only", title="Previous Month Only"),
                # Prior-month completed spend on conv-cross-month ($0.35)
                AIUsageLog(
                    id="log-prev-month",
                    conversation_id="conv-cross-month",
                    operation="generate_reply",
                    provider="google",
                    model="gemini-3.1-flash-lite",
                    status="completed",
                    input_tokens=500,
                    output_tokens=200,
                    total_tokens=700,
                    reserved_cost_usd=Decimal("0"),
                    estimated_cost_usd=Decimal("0.350000"),
                    lease_expires_at=prev_month_ts + timedelta(seconds=60),
                    created_at=prev_month_ts,
                    completed_at=prev_month_ts,
                ),
                # Prior-month-only conversation ($0.75) has reached its lifetime cap without current-month activity.
                AIUsageLog(
                    id="log-prev-only",
                    conversation_id="conv-prev-only",
                    operation="generate_reply",
                    provider="google",
                    model="gemini-3.1-flash-lite",
                    status="completed",
                    input_tokens=500,
                    output_tokens=200,
                    total_tokens=700,
                    reserved_cost_usd=Decimal("0"),
                    estimated_cost_usd=Decimal("0.750000"),
                    lease_expires_at=prev_month_ts + timedelta(seconds=60),
                    created_at=prev_month_ts,
                    completed_at=prev_month_ts,
                ),
                # Current-month pending reservation on conv-cross-month ($0.15) -> lifetime = $0.50!
                AIUsageLog(
                    id="log-curr-month-pending",
                    conversation_id="conv-cross-month",
                    operation="extract_facts",
                    provider="google",
                    model="gemini-3.1-flash-lite",
                    status="pending",
                    reserved_cost_usd=Decimal("0.150000"),
                    lease_expires_at=now + timedelta(seconds=60),
                    created_at=now,
                ),
                AppSetting(key=KEY_PER_CONVERSATION_CAP, value="0.50"),
            ]
        )
        db.commit()

    with TestClient(app) as admin_client:
        assert (
            admin_client.post(
                "/api/admin/auth/login",
                json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
            ).status_code
            == 200
        )

        # 1) Lifetime metrics include both the cross-month conversation ($0.50, including pending)
        #    and the prior-month-only conversation ($0.75). Daily/monthly remain period-scoped.
        s1 = admin_client.get("/api/admin/ai-usage/summary").json()
        assert s1["today"]["reserved_cost_usd"] == pytest.approx(0.15)
        assert s1["month"]["estimated_cost_usd"] == pytest.approx(0.0)
        assert s1["month"]["reserved_cost_usd"] == pytest.approx(0.15)
        assert s1["limits"]["per_conversation"]["max_conversation_spend_usd"] == pytest.approx(0.75)
        assert s1["limits"]["per_conversation"]["max_used_pct"] == pytest.approx(100.0)
        assert s1["limits"]["per_conversation"]["conversations_at_limit"] == 2
        assert s1["limits"]["per_conversation"]["limit_reached"] is True
        assert s1["limits"]["per_conversation"]["warning_reached"] is True

        # 2) Unlimited per-conversation cap (null) -> no conversation warning/limit flags
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"per_conversation_cap_usd": None},
            ).status_code
            == 200
        )
        s2 = admin_client.get("/api/admin/ai-usage/summary").json()
        assert s2["limits"]["per_conversation"]["cap_usd"] is None
        assert s2["limits"]["per_conversation"]["max_conversation_spend_usd"] == pytest.approx(0.75)
        assert s2["limits"]["per_conversation"]["max_used_pct"] == 0.0
        assert s2["limits"]["per_conversation"]["warning_reached"] is False
        assert s2["limits"]["per_conversation"]["limit_reached"] is False

        # 3) Zero daily & monthly caps with protection enabled -> immediately at 100% / limit_reached
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"daily_cap_usd": 0.0, "monthly_cap_usd": 0.0},
            ).status_code
            == 200
        )
        s3 = admin_client.get("/api/admin/ai-usage/summary").json()
        assert s3["limits"]["daily"]["used_pct"] == pytest.approx(100.0)
        assert s3["limits"]["daily"]["warning_reached"] is True
        assert s3["limits"]["daily"]["limit_reached"] is True
        assert s3["limits"]["monthly"]["used_pct"] == pytest.approx(100.0)
        assert s3["limits"]["monthly"]["warning_reached"] is True
        assert s3["limits"]["monthly"]["limit_reached"] is True

        # 4) Spending protection disabled -> warning_reached & limit_reached are False even at $0.00 caps
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"spending_protection_enabled": False, "per_conversation_cap_usd": 0.50},
            ).status_code
            == 200
        )
        s4 = admin_client.get("/api/admin/ai-usage/summary").json()
        assert s4["settings"]["spending_protection_enabled"] is False
        assert s4["limits"]["daily"]["warning_reached"] is False
        assert s4["limits"]["daily"]["limit_reached"] is False
        assert s4["limits"]["monthly"]["warning_reached"] is False
        assert s4["limits"]["monthly"]["limit_reached"] is False
        assert s4["limits"]["per_conversation"]["warning_reached"] is False
        assert s4["limits"]["per_conversation"]["limit_reached"] is False

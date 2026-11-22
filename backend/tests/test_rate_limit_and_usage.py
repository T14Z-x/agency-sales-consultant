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
from app.models import AIUsageLog, AdminUser, AuditLog, Conversation, Message
from app.usage_controls import AISpendingLimitError, reserve_ai_budget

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

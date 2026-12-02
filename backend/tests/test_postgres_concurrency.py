"""Opt-in PostgreSQL 16 concurrency & transaction isolation tests (Stage 2.1).

Skipped automatically unless TEST_POSTGRES_URL is set, e.g.:
  TEST_POSTGRES_URL=postgresql+psycopg://app:app@localhost:5432/ai_sales_test \
    ./.venv/bin/python -m pytest -v backend/tests/test_postgres_concurrency.py

Never silently falls back to SQLite.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import os
import threading
from urllib.parse import urlparse

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AIUsageLog, AppSetting, Conversation, Message, RateLimitCounter
from app.rate_limit import enforce_rate_limit
from app.sales_intelligence import ExtractedProfileUpdate
from app.usage_controls import (
    AISpendingLimitError,
    KEY_BUDGET_GUARD,
    reserve_ai_budget,
    verify_ai_available,
)

TEST_POSTGRES_URL = os.getenv("TEST_POSTGRES_URL", "").strip()

pytestmark = pytest.mark.skipif(
    not TEST_POSTGRES_URL,
    reason="Set TEST_POSTGRES_URL to run real PostgreSQL 16 concurrency tests.",
)


@pytest.fixture
def pg_env(tmp_path, monkeypatch):
    assert TEST_POSTGRES_URL.startswith("postgresql"), (
        "TEST_POSTGRES_URL must point to PostgreSQL, never SQLite."
    )
    parsed_url = urlparse(TEST_POSTGRES_URL)
    assert parsed_url.path.lstrip("/") == "ai_sales_test", (
        "TEST_POSTGRES_URL must explicitly target the disposable 'ai_sales_test' database."
    )
    assert parsed_url.port == 5433, (
        "TEST_POSTGRES_URL must target port 5433 to avoid ever connecting to the dev database on port 5432."
    )
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(
        "app.main.extract_profile_facts",
        lambda *args, **kwargs: ExtractedProfileUpdate(),
    )

    engine = create_engine(TEST_POSTGRES_URL, pool_pre_ping=True)
    assert engine.dialect.name == "postgresql"
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    SessionMaker = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def override_get_db():
        db = SessionMaker()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield SessionMaker
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def test_postgres_concurrent_same_client_message_id_single_gemini_call(
    pg_env, monkeypatch
):
    SessionMaker = pg_env
    entered_llm = threading.Event()
    release_llm = threading.Event()
    calls = {"count": 0}
    lock = threading.Lock()

    def slow_reply(messages, preferred_language):
        with lock:
            calls["count"] += 1
        entered_llm.set()
        assert release_llm.wait(timeout=10)
        return "Single PostgreSQL reply."

    monkeypatch.setattr("app.main.generate_reply", slow_reply)

    with TestClient(app) as bootstrap:
        conv_id = bootstrap.post("/api/conversations", json={}).json()["id"]
        cookie_val = bootstrap.cookies.get("visitor_session")

    payload = {"client_message_id": "pg-same-id-1", "content": "Build our portal"}

    def post_same():
        with TestClient(app) as c:
            c.cookies.set("visitor_session", cookie_val)
            return c.post(f"/api/conversations/{conv_id}/messages", json=payload)

    with ThreadPoolExecutor(max_workers=3) as pool:
        f1 = pool.submit(post_same)
        assert entered_llm.wait(timeout=10)
        f2 = pool.submit(post_same)
        f3 = pool.submit(post_same)
        r2 = f2.result(timeout=15)
        r3 = f3.result(timeout=15)
        release_llm.set()
        r1 = f1.result(timeout=15)

    responses = [r1, r2, r3]
    statuses = [r.status_code for r in responses]
    assert 500 not in statuses
    assert r1.status_code == 200
    for other in (r2, r3):
        assert other.status_code in (200, 409)
        if other.status_code == 409:
            assert other.json()["detail"]["code"] == "message_in_progress"
            assert other.headers.get("Retry-After") == "3"

    assert calls["count"] == 1
    with SessionMaker() as db:
        rows = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv_id)
            .order_by(Message.sequence_no)
        ).all()
        assert [r.role for r in rows] == ["user", "assistant"]
        assert rows[0].processing_status == "completed"
        assert rows[1].reply_to_message_id == "pg-same-id-1"


def test_postgres_concurrent_distinct_messages_linked_monotonic_replies(
    pg_env, monkeypatch
):
    SessionMaker = pg_env
    barrier = threading.Barrier(2, timeout=10)

    def simultaneous_reply(messages, preferred_language):
        barrier.wait()
        return f"PG reply to: {messages[-1][1]}"

    monkeypatch.setattr("app.main.generate_reply", simultaneous_reply)

    with TestClient(app) as bootstrap:
        conv_id = bootstrap.post("/api/conversations", json={}).json()["id"]
        cookie_val = bootstrap.cookies.get("visitor_session")

    def post_msg(msg_id: str, content: str):
        with TestClient(app) as c:
            c.cookies.set("visitor_session", cookie_val)
            return c.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": msg_id, "content": content},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(post_msg, "pg-distinct-1", "Question A")
        f2 = pool.submit(post_msg, "pg-distinct-2", "Question B")
        r1 = f1.result(timeout=15)
        r2 = f2.result(timeout=15)

    assert r1.status_code == 200
    assert r2.status_code == 200

    with SessionMaker() as db:
        rows = db.scalars(
            select(Message)
            .where(Message.conversation_id == conv_id)
            .order_by(Message.sequence_no)
        ).all()
        assert len(rows) == 4
        assert [r.sequence_no for r in rows] == [1, 2, 3, 4]
        assistants = {r.reply_to_message_id: r for r in rows if r.role == "assistant"}
        assert set(assistants.keys()) == {"pg-distinct-1", "pg-distinct-2"}


def test_postgres_concurrent_ai_spending_cap_cannot_overspend(pg_env, monkeypatch):
    SessionMaker = pg_env
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 0.50)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 10.0)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 100.0)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 100.0)

    # Each reservation costs $0.40 against a $0.50 daily cap -> exactly 1 of 4 may succeed.
    barrier = threading.Barrier(4, timeout=10)
    outcomes: list[str] = []
    lock = threading.Lock()

    def worker(_: int):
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
                    outcomes.append("ok")
            except AISpendingLimitError:
                with lock:
                    outcomes.append("blocked")

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(worker, range(4)))

    assert outcomes.count("ok") == 1
    assert outcomes.count("blocked") == 3
    with SessionMaker() as db:
        total_reserved = sum(
            float(row.reserved_cost_usd) for row in db.scalars(select(AIUsageLog)).all()
        )
        assert total_reserved <= 0.50


def test_postgres_rate_limit_persists_when_downstream_fails(pg_env, monkeypatch):
    SessionMaker = pg_env
    monkeypatch.setattr(settings, "rate_limit_enabled", True)

    with SessionMaker() as db:
        enforce_rate_limit(
            db,
            endpoint="messages_send",
            scope_type="session",
            scope_id="pg-rl-persist-session",
            limit=5,
            window_seconds=600,
        )
        db.add(Conversation(id="pg-rolled-back-conv", title="Discard me"))
        db.rollback()

    with SessionMaker() as observer:
        counters = observer.scalars(select(RateLimitCounter)).all()
        assert len(counters) == 1
        assert counters[0].hit_count == 1
        assert observer.get(Conversation, "pg-rolled-back-conv") is None


def test_postgres_verify_ai_available_releases_global_budget_guard_lock(pg_env):
    SessionMaker = pg_env
    with SessionMaker() as seed_db:
        seed_db.add(
            AIUsageLog(
                id="pg-expired-lease",
                operation="generate_reply",
                provider="google",
                model="gemini",
                status="pending",
                reserved_cost_usd=Decimal("0.400000"),
                lease_expires_at=datetime.now(timezone.utc) - timedelta(seconds=30),
            )
        )
        seed_db.commit()

    with SessionMaker() as caller_db:
        snapshot = verify_ai_available(caller_db)
        assert snapshot.paused is False

        # While caller_db is still open, another PostgreSQL session MUST be able to
        # acquire ai_budget_guard with FOR UPDATE NOWAIT without blocking/failing.
        with SessionMaker() as second_db:
            guard = second_db.execute(
                select(AppSetting)
                .where(AppSetting.key == KEY_BUDGET_GUARD)
                .with_for_update(nowait=True)
            ).scalar_one()
            assert guard.key == KEY_BUDGET_GUARD
            reconciled = second_db.get(AIUsageLog, "pg-expired-lease")
            assert reconciled is not None
            assert reconciled.status == "failed"
            assert reconciled.error_code == "lease_expired"
            second_db.rollback()

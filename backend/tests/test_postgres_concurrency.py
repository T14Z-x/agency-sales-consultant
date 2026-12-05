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
import uuid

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


def _require_isolated_postgres_url() -> str:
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
    return TEST_POSTGRES_URL


@pytest.fixture
def pg_env(tmp_path, monkeypatch):
    _require_isolated_postgres_url()
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "llm_api_key", "")
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 0.10)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 0.40)
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", True)
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 5.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", None)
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


def test_postgres_concurrent_per_conversation_cap_cannot_overspend(pg_env, monkeypatch):
    SessionMaker = pg_env
    monkeypatch.setattr(settings, "ai_daily_spend_cap_usd", 50.0)
    monkeypatch.setattr(settings, "ai_monthly_spend_cap_usd", 500.0)
    monkeypatch.setattr(settings, "ai_per_conversation_cap_usd", 0.50)
    monkeypatch.setattr(settings, "llm_input_cost_per_1m_tokens", 100.0)
    monkeypatch.setattr(settings, "llm_output_cost_per_1m_tokens", 100.0)

    conv_a = "pg-conv-cap-a"
    conv_b = "pg-conv-cap-b"
    with SessionMaker() as seed_db:
        seed_db.add_all(
            [
                Conversation(id=conv_a, title="PG Conversation Cap A"),
                Conversation(id=conv_b, title="PG Conversation Cap B"),
            ]
        )
        seed_db.commit()

    # Each reservation costs $0.40 against a $0.50 per-conversation cap -> exactly 1 of 4 may succeed.
    barrier = threading.Barrier(4, timeout=10)
    outcomes: list[str] = []
    blocked_scopes: list[str] = []
    leaked_transactions: list[bool] = []
    lock = threading.Lock()

    def worker(_: int):
        barrier.wait()
        with SessionMaker() as db:
            try:
                reserve_ai_budget(
                    db,
                    conversation_id=conv_a,
                    visitor_session_id=None,
                    operation="generate_reply",
                    estimated_input_tokens=2000,
                    max_output_tokens=2000,
                )
                with lock:
                    outcomes.append("ok")
                    leaked_transactions.append(db.in_transaction())
            except AISpendingLimitError as error:
                with lock:
                    outcomes.append("blocked")
                    blocked_scopes.append(error.scope)
                    leaked_transactions.append(db.in_transaction())

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(worker, range(4)))

    assert outcomes.count("ok") == 1
    assert outcomes.count("blocked") == 3
    assert blocked_scopes == ["conversation", "conversation", "conversation"]
    assert leaked_transactions == [False, False, False, False]

    with SessionMaker() as db:
        rows_a = list(
            db.scalars(
                select(AIUsageLog).where(AIUsageLog.conversation_id == conv_a)
            ).all()
        )
        assert len(rows_a) == 1
        completed_a = sum(
            float(row.estimated_cost_usd or 0)
            for row in rows_a
            if row.status == "completed"
        )
        pending_a = sum(
            float(row.reserved_cost_usd or 0)
            for row in rows_a
            if row.status == "pending"
        )
        assert completed_a + pending_a <= 0.50
        assert completed_a + pending_a == pytest.approx(0.40)

        # A reservation for a different conversation must still succeed cleanly.
        other_usage_id, _ = reserve_ai_budget(
            db,
            conversation_id=conv_b,
            visitor_session_id=None,
            operation="generate_reply",
            estimated_input_tokens=2000,
            max_output_tokens=2000,
        )
        assert other_usage_id

        # Confirm the global ai_budget_guard row lock is released and not held by any session.
        guard = db.execute(
            select(AppSetting)
            .where(AppSetting.key == KEY_BUDGET_GUARD)
            .with_for_update(nowait=True)
        ).scalar_one()
        assert guard.key == KEY_BUDGET_GUARD
        db.rollback()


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


# ---------------------------------------------------------------------------
# PostgreSQL 16 Migration Ledger, Advisory Lock & Rollback Integration Tests
# ---------------------------------------------------------------------------


def _pg_schema_url(base_url: str, schema_name: str) -> str:
    sep = "&" if "?" in base_url else "?"
    return f"{base_url}{sep}options=-csearch_path%3D{schema_name}"


def test_postgres_concurrent_migration_runners_serialize_with_advisory_lock():
    import psycopg
    import run_migrations as rm

    base_url = _require_isolated_postgres_url()
    schema_name = f"mig_test_conc_{uuid.uuid4().hex[:10]}"
    raw_base = base_url.replace("postgresql+psycopg://", "postgresql://")
    schema_url = _pg_schema_url(base_url, schema_name)

    with psycopg.connect(raw_base, autocommit=True) as admin_conn:
        admin_conn.execute(f"CREATE SCHEMA {schema_name}")
    try:
        results: list[rm.MigrationRunResult] = []
        errors: list[Exception] = []

        def worker() -> None:
            try:
                results.append(rm.run_migrations(database_url=schema_url))
            except Exception as exc:
                errors.append(exc)

        t1 = threading.Thread(target=worker)
        t2 = threading.Thread(target=worker)
        t1.start()
        t2.start()
        t1.join()
        t2.join()

        assert errors == []
        assert len(results) == 2
        applied_counts = sorted(len(r.applied) for r in results)
        assert applied_counts == [0, len(rm.BASELINE_SIGNATURES)]
    finally:
        with psycopg.connect(raw_base, autocommit=True) as admin_conn:
            admin_conn.execute(f"DROP SCHEMA IF EXISTS {schema_name} CASCADE")


def test_postgres_migration_failure_rolls_back_and_recovers(tmp_path):
    import psycopg
    import run_migrations as rm

    base_url = _require_isolated_postgres_url()
    schema_name = f"mig_test_rb_{uuid.uuid4().hex[:10]}"
    raw_base = base_url.replace("postgresql+psycopg://", "postgresql://")
    schema_url = _pg_schema_url(base_url, schema_name)

    (tmp_path / "001_create_alpha.sql").write_text(
        "CREATE TABLE alpha (id INT PRIMARY KEY);",
        encoding="utf-8",
    )
    (tmp_path / "002_fail_midway.sql").write_text(
        "CREATE TABLE beta (id INT PRIMARY KEY);\nINVALID SYNTAX HERE;",
        encoding="utf-8",
    )

    with psycopg.connect(raw_base, autocommit=True) as admin_conn:
        admin_conn.execute(f"CREATE SCHEMA {schema_name}")
    try:
        with pytest.raises(psycopg.Error):
            rm.run_migrations(database_url=schema_url, migrations_path=tmp_path)

        # beta must NOT exist (rolled back) and 002 must NOT be in schema_migrations
        with psycopg.connect(
            schema_url.replace("postgresql+psycopg://", "postgresql://")
        ) as check_conn:
            beta = check_conn.execute("SELECT to_regclass('beta')").fetchone()
            assert beta is not None and beta[0] is None
            rows = check_conn.execute(
                "SELECT filename FROM schema_migrations ORDER BY filename"
            ).fetchall()
            assert [r[0] for r in rows] == ["001_create_alpha.sql"]

        # Fix 002 and re-run -> recovers cleanly
        (tmp_path / "002_fail_midway.sql").write_text(
            "CREATE TABLE beta (id INT PRIMARY KEY);",
            encoding="utf-8",
        )
        recovered = rm.run_migrations(database_url=schema_url, migrations_path=tmp_path)
        assert recovered.already_applied == ["001_create_alpha.sql"]
        assert recovered.applied == ["002_fail_midway.sql"]
    finally:
        with psycopg.connect(raw_base, autocommit=True) as admin_conn:
            admin_conn.execute(f"DROP SCHEMA IF EXISTS {schema_name} CASCADE")


def test_postgres_baseline_existing_adopts_complete_and_refuses_partial_schema():
    import psycopg
    import run_migrations as rm

    base_url = _require_isolated_postgres_url()
    schema_name = f"mig_test_base_{uuid.uuid4().hex[:10]}"
    raw_base = base_url.replace("postgresql+psycopg://", "postgresql://")
    schema_url = _pg_schema_url(base_url, schema_name)
    raw_schema = schema_url.replace("postgresql+psycopg://", "postgresql://")

    with psycopg.connect(raw_base, autocommit=True) as admin_conn:
        admin_conn.execute(f"CREATE SCHEMA {schema_name}")
    try:
        # Apply only 001..005 manually (partial pre-ledger DB) -> baseline must refuse
        with psycopg.connect(raw_schema, autocommit=True) as conn:
            for path in rm.discover_migrations()[:5]:
                conn.execute(path.read_text(encoding="utf-8"))

        with pytest.raises(rm.BaselineVerificationError):
            rm.run_migrations(database_url=schema_url, baseline_existing=True)

        # Apply remaining migrations manually (complete pre-ledger DB) -> baseline succeeds
        with psycopg.connect(raw_schema, autocommit=True) as conn:
            for path in rm.discover_migrations()[5:]:
                conn.execute(path.read_text(encoding="utf-8"))

        baselined = rm.run_migrations(database_url=schema_url, baseline_existing=True)
        assert len(baselined.baselined) == len(rm.BASELINE_SIGNATURES)

        # Follow-up dry-run shows 0 pending and all migrations already applied
        dry = rm.run_migrations(database_url=schema_url, dry_run=True)
        assert len(dry.already_applied) == len(rm.BASELINE_SIGNATURES)
        assert dry.pending == []
        assert dry.mismatches == []
    finally:
        with psycopg.connect(raw_base, autocommit=True) as admin_conn:
            admin_conn.execute(f"DROP SCHEMA IF EXISTS {schema_name} CASCADE")


def test_postgres_retention_advisory_lock_contention_and_release(monkeypatch):
    from sqlalchemy import text
    from app.config import Settings
    from app.database import create_database_engine
    import run_retention as rr

    base_url = _require_isolated_postgres_url()
    cfg = Settings(_env_file=None, app_env="development", database_url=base_url)

    engine_a = create_database_engine(base_url, cfg)
    engine_b = create_database_engine(base_url, cfg)
    try:
        # 1. Connection A holds the pinned retention advisory lock
        with engine_a.connect() as conn_a:
            assert rr._try_acquire_advisory_lock(conn_a) is True
            try:
                # 2. Connection B (via execute_retention_cli) MUST hit lock contention
                cleanup_ran = False

                def _spy_cleanup(*_args, **_kwargs):
                    nonlocal cleanup_ran
                    cleanup_ran = True
                    return rr.RetentionRunSummary(dry_run=True)

                monkeypatch.setattr(rr, "run_retention_cleanup", _spy_cleanup)
                with pytest.raises(rr.RetentionLockContentionError):
                    rr.execute_retention_cli(dry_run=True, cfg=cfg, engine=engine_b)
                assert cleanup_ran is False
            finally:
                rr._release_advisory_lock(conn_a)

        # 3. After A releases, B acquires, runs, and releases on success
        monkeypatch.setattr(
            rr,
            "run_retention_cleanup",
            lambda *_args, **_kwargs: rr.RetentionRunSummary(dry_run=True),
        )
        monkeypatch.setattr(rr, "record_audit_event", lambda *_args, **_kwargs: None)
        res = rr.execute_retention_cli(dry_run=True, cfg=cfg, engine=engine_b)
        assert res.dry_run is True

        with engine_a.connect() as check_conn:
            locks = check_conn.execute(
                text("SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory'")
            ).scalar_one()
            assert locks == 0

        # 4. On exception inside cleanup, B STILL releases the advisory lock cleanly
        monkeypatch.setattr(
            rr,
            "run_retention_cleanup",
            lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("pg cleanup boom")),
        )
        with pytest.raises(RuntimeError, match="pg cleanup boom"):
            rr.execute_retention_cli(dry_run=True, cfg=cfg, engine=engine_b)

        with engine_a.connect() as check_conn:
            locks_after_err = check_conn.execute(
                text("SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory'")
            ).scalar_one()
            assert locks_after_err == 0
    finally:
        engine_a.dispose()
        engine_b.dispose()


def test_postgres_concurrent_ai_provider_config_updates_serialize_safely(
    pg_env, monkeypatch
):
    from app.ai_config import (
        KEY_ACTIVE_AI_MODEL,
        KEY_PROVIDER_CONFIG_GUARD,
        acquire_provider_config_lock,
        resolve_runtime_ai_config,
        store_encrypted_provider_credential,
    )
    from app.ai_credentials_crypto import generate_encryption_key

    SessionMaker = pg_env
    enc_key = generate_encryption_key()
    monkeypatch.setattr(settings, "ai_credentials_encryption_key", enc_key)
    monkeypatch.setattr(settings, "llm_provider", "google")
    monkeypatch.setattr(settings, "llm_model", "gemini-3.1-flash-lite")

    candidates = [
        ("AIzaSyConcurrentKeyWorker0001", "gemini-2.5-flash"),
        ("AIzaSyConcurrentKeyWorker0002", "gemini-2.5-pro"),
        ("AIzaSyConcurrentKeyWorker0003", "gemini-2.5-flash-lite"),
        ("AIzaSyConcurrentKeyWorker0004", "gemini-3.1-flash-lite"),
    ]
    barrier = threading.Barrier(4, timeout=10)
    errors: list[Exception] = []
    lock = threading.Lock()

    def worker(idx: int):
        api_key, model_name = candidates[idx]
        barrier.wait()
        try:
            with SessionMaker() as db:
                acquire_provider_config_lock(db)
                store_encrypted_provider_credential(
                    db,
                    provider="google",
                    plaintext_api_key=api_key,
                    updated_by=None,
                    last_tested_at=datetime.now(timezone.utc),
                    last_test_status="passed",
                )
                row = db.get(AppSetting, KEY_ACTIVE_AI_MODEL)
                if row is None:
                    db.add(AppSetting(key=KEY_ACTIVE_AI_MODEL, value=model_name))
                else:
                    row.value = model_name
                db.commit()
        except Exception as exc:  # pragma: no cover - captured for assertion
            with lock:
                errors.append(exc)

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(worker, range(4)))

    assert errors == []

    with SessionMaker() as db:
        resolved = resolve_runtime_ai_config(db)
        assert resolved.api_key_source == "database"
        assert resolved.model_source == "database"
        assert (resolved.api_key, resolved.model) in candidates

        guard = db.execute(
            select(AppSetting)
            .where(AppSetting.key == KEY_PROVIDER_CONFIG_GUARD)
            .with_for_update(nowait=True)
        ).scalar_one()
        assert guard.key == KEY_PROVIDER_CONFIG_GUARD
        db.rollback()

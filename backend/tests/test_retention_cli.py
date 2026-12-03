"""Focused unit tests for standalone retention cleanup CLI (Step 3C-3)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.database import Base, create_database_engine
from app.models import AuditLog, VisitorSession
import run_migrations as rm
import run_retention as rr


def _make_sqlite_db(tmp_path: Path) -> tuple[str, sessionmaker]:
    db_url = f"sqlite:///{tmp_path / 'retention_cli_test.db'}"
    eng = create_database_engine(db_url)
    Base.metadata.create_all(bind=eng)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    return db_url, factory


def _seed_expired_visitor_session(factory: sessionmaker) -> str:
    old_time = datetime.now(timezone.utc) - timedelta(days=60)
    with factory() as db:
        row = VisitorSession(
            id="expired-session-cli-001",
            token_hash="hash-expired-001",
            expires_at=old_time,
            created_at=old_time - timedelta(days=7),
        )
        db.add(row)
        db.commit()
    return "expired-session-cli-001"


def test_advisory_lock_key_distinct_from_migration_lock_key():
    assert rr.RETENTION_ADVISORY_LOCK_KEY != rm.ADVISORY_LOCK_KEY


def test_default_cli_runs_dry_run_without_deleting_and_records_audit_log(
    tmp_path: Path, monkeypatch, capsys
):
    db_url, factory = _make_sqlite_db(tmp_path)
    session_id = _seed_expired_visitor_session(factory)

    monkeypatch.setattr(rr.settings, "database_url", db_url)
    monkeypatch.setattr(rr.settings, "app_env", "development")

    code = rr.main([])
    assert code == rr.EXIT_SUCCESS

    out = json.loads(capsys.readouterr().out)
    assert out["status"] == "ok"
    assert out["mode"] == "dry_run"
    assert out["summary"]["dry_run"] is True
    assert out["summary"]["expired_visitor_sessions_deleted"] == 1

    # Dry-run MUST NOT delete the expired session
    with factory() as db:
        assert db.get(VisitorSession, session_id) is not None
        audit = db.scalar(
            select(AuditLog).where(AuditLog.action == "retention.run.cli")
        )
        assert audit is not None
        assert audit.actor_user_id is None
        assert audit.entity_type == "retention"
        assert audit.metadata_json["dry_run"] is True


def test_execute_flag_deletes_eligible_records_and_records_audit_log(
    tmp_path: Path, monkeypatch, capsys
):
    db_url, factory = _make_sqlite_db(tmp_path)
    session_id = _seed_expired_visitor_session(factory)

    monkeypatch.setattr(rr.settings, "database_url", db_url)
    monkeypatch.setattr(rr.settings, "app_env", "development")

    code = rr.main(["--execute", "--batch-size", "25"])
    assert code == rr.EXIT_SUCCESS

    out = json.loads(capsys.readouterr().out)
    assert out["mode"] == "execute"
    assert out["batch_size"] == 25
    assert out["summary"]["dry_run"] is False
    assert out["summary"]["expired_visitor_sessions_deleted"] == 1

    with factory() as db:
        assert db.get(VisitorSession, session_id) is None
        audit = db.scalar(
            select(AuditLog).where(AuditLog.action == "retention.run.cli")
        )
        assert audit is not None
        assert audit.actor_user_id is None
        assert audit.metadata_json["dry_run"] is False
        assert audit.metadata_json["batch_size"] == 25


def test_conflicting_dry_run_and_execute_flags_rejected(monkeypatch, capsys):
    called = False

    def _should_not_run(**_kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(rr, "execute_retention_cli", _should_not_run)
    code = rr.main(["--dry-run", "--execute"])
    assert code == rr.EXIT_CONFIG_ERROR
    assert called is False
    assert "Conflicting flags" in capsys.readouterr().err


@pytest.mark.parametrize("bad_batch", ["0", "-5", "1001"])
def test_invalid_batch_size_rejected(bad_batch: str, monkeypatch, capsys):
    monkeypatch.setattr(rr.settings, "database_url", "sqlite:///:memory:")
    monkeypatch.setattr(rr.settings, "app_env", "development")
    code = rr.main(["--dry-run", "--batch-size", bad_batch])
    assert code == rr.EXIT_CONFIG_ERROR
    assert "--batch-size" in capsys.readouterr().err


def test_missing_or_insecure_database_config_fails_without_leaking_secrets(
    monkeypatch, capsys
):
    monkeypatch.setattr(rr.settings, "database_url", "")
    code = rr.main(["--dry-run"])
    assert code == rr.EXIT_CONFIG_ERROR
    assert "DATABASE_URL" in capsys.readouterr().err

    secret_pw = "SuperSecretDbPassword99!"
    monkeypatch.setattr(rr.settings, "app_env", "production")
    monkeypatch.setattr(rr.settings, "app_secret_key", "replace-me")
    monkeypatch.setattr(
        rr.settings,
        "database_url",
        f"postgresql+psycopg://prod:{secret_pw}@localhost:5432/ai_sales",
    )
    code_prod = rr.main(["--dry-run"])
    captured = capsys.readouterr()
    assert code_prod == rr.EXIT_CONFIG_ERROR
    assert secret_pw not in captured.out
    assert secret_pw not in captured.err


def test_reuses_run_retention_cleanup_service_directly(tmp_path: Path, monkeypatch):
    db_url, _ = _make_sqlite_db(tmp_path)
    calls: list[tuple[bool, int]] = []
    real_fn = rr.run_retention_cleanup

    def _spy(db: Session, *, dry_run: bool = True, batch_size: int = 100, now=None):
        calls.append((dry_run, batch_size))
        return real_fn(db, dry_run=dry_run, batch_size=batch_size, now=now)

    monkeypatch.setattr(rr, "run_retention_cleanup", _spy)
    cfg = Settings(_env_file=None, app_env="development", database_url=db_url)
    rr.execute_retention_cli(dry_run=True, batch_size=42, cfg=cfg)
    assert calls == [(True, 42)]


class _FakePinnedLockConnection:
    """Simulated physical PostgreSQL connection pinned for advisory locking."""

    def __init__(self, *, lock_result: bool, events: list[tuple[str, str]]) -> None:
        self.lock_result = lock_result
        self.events = events
        self.closed = False
        self.conn_id = "phys-lock-conn-1"

    def __enter__(self) -> _FakePinnedLockConnection:
        self.events.append(("lock_conn_enter", self.conn_id))
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        self.closed = True
        self.events.append(("lock_conn_exit", self.conn_id))

    def execute(self, stmt, params=None):
        sql_str = str(stmt)
        res = MagicMock()
        if "pg_try_advisory_lock" in sql_str:
            assert params == {"lock_key": rr.RETENTION_ADVISORY_LOCK_KEY}
            self.events.append(("pg_try_advisory_lock", self.conn_id))
            res.scalar.return_value = self.lock_result
        elif "pg_advisory_unlock" in sql_str:
            assert params == {"lock_key": rr.RETENTION_ADVISORY_LOCK_KEY}
            assert self.closed is False, "Lock connection was closed before unlock!"
            self.events.append(("pg_advisory_unlock", self.conn_id))
            res.scalar.return_value = True
        return res

    def commit(self) -> None:
        self.events.append(("lock_conn_commit", self.conn_id))

    def rollback(self) -> None:
        self.events.append(("lock_conn_rollback", self.conn_id))


class _FakePgEngine:
    """Minimal Engine double separating pinned lock_conn from cleanup Session."""

    def __init__(self, *, lock_result: bool) -> None:
        self.dialect = SimpleNamespace(name="postgresql")
        self.events: list[tuple[str, str]] = []
        self.lock_conn = _FakePinnedLockConnection(
            lock_result=lock_result, events=self.events
        )
        self.disposed = False

    def connect(self) -> _FakePinnedLockConnection:
        return self.lock_conn

    def dispose(self) -> None:
        self.disposed = True


def _make_cleanup_session_double(events: list[tuple[str, str]], *, fail_commit: bool = False):
    sess = MagicMock(spec=Session)

    def _commit():
        events.append(("cleanup_session_commit", "pooled-work-conn"))
        if fail_commit:
            raise RuntimeError("audit commit failure")

    sess.commit.side_effect = _commit
    sess.rollback.side_effect = lambda: events.append(("cleanup_session_rollback", "pooled-work-conn"))
    sess.close.side_effect = lambda: events.append(("cleanup_session_close", "pooled-work-conn"))
    return sess


def test_advisory_lock_contention_exits_cleanly_without_running_cleanup(monkeypatch):
    fake_engine = _FakePgEngine(lock_result=False)
    cleanup_called = False

    def _spy_cleanup(*_args, **_kwargs):
        nonlocal cleanup_called
        cleanup_called = True

    monkeypatch.setattr(rr, "run_retention_cleanup", _spy_cleanup)
    cfg = Settings(
        _env_file=None,
        app_env="development",
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
    )

    with pytest.raises(rr.RetentionLockContentionError):
        rr.execute_retention_cli(dry_run=True, cfg=cfg, engine=fake_engine)

    assert cleanup_called is False
    event_names = [e[0] for e in fake_engine.events]
    assert "pg_try_advisory_lock" in event_names
    assert "pg_advisory_unlock" not in event_names
    assert fake_engine.lock_conn.closed is True


def test_advisory_lock_pinned_same_connection_across_multiple_cleanup_commits(monkeypatch):
    fake_engine = _FakePgEngine(lock_result=True)
    work_session = _make_cleanup_session_double(fake_engine.events)
    monkeypatch.setattr(rr, "Session", lambda **_kwargs: work_session)

    def _multi_commit_cleanup(db, *, dry_run=True, batch_size=100):
        # Verify lock_conn is still checked out and unclosed across multiple commits
        assert fake_engine.lock_conn.closed is False
        db.commit()
        assert fake_engine.lock_conn.closed is False
        db.commit()
        assert fake_engine.lock_conn.closed is False
        return rr.RetentionRunSummary(dry_run=dry_run)

    monkeypatch.setattr(rr, "run_retention_cleanup", _multi_commit_cleanup)
    monkeypatch.setattr(rr, "record_audit_event", lambda *_args, **_kwargs: None)

    cfg = Settings(
        _env_file=None,
        app_env="development",
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
    )
    rr.execute_retention_cli(dry_run=False, cfg=cfg, engine=fake_engine)

    # Acquire & release MUST use the exact same physical connection ID, and
    # unlock MUST occur AFTER all cleanup & audit commits and BEFORE lock_conn exits.
    lock_acq = [e for e in fake_engine.events if e[0] == "pg_try_advisory_lock"]
    lock_rel = [e for e in fake_engine.events if e[0] == "pg_advisory_unlock"]
    assert lock_acq == [("pg_try_advisory_lock", "phys-lock-conn-1")]
    assert lock_rel == [("pg_advisory_unlock", "phys-lock-conn-1")]

    names = [e[0] for e in fake_engine.events]
    last_cleanup_commit = max(i for i, n in enumerate(names) if n == "cleanup_session_commit")
    unlock_idx = names.index("pg_advisory_unlock")
    exit_idx = names.index("lock_conn_exit")
    assert last_cleanup_commit < unlock_idx < exit_idx


def test_advisory_lock_released_when_cleanup_or_audit_raises(monkeypatch):
    cfg = Settings(
        _env_file=None,
        app_env="development",
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
    )

    # 1. Cleanup raises -> pinned lock_conn MUST still release lock before closing
    err_engine = _FakePgEngine(lock_result=True)
    err_session = _make_cleanup_session_double(err_engine.events)
    monkeypatch.setattr(rr, "Session", lambda **_kwargs: err_session)
    monkeypatch.setattr(
        rr,
        "run_retention_cleanup",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(RuntimeError("cleanup boom")),
    )
    with pytest.raises(RuntimeError, match="cleanup boom"):
        rr.execute_retention_cli(dry_run=False, cfg=cfg, engine=err_engine)
    assert ("pg_advisory_unlock", "phys-lock-conn-1") in err_engine.events
    assert err_engine.lock_conn.closed is True

    # 2. Audit commit raises -> pinned lock_conn MUST still release lock before closing
    audit_engine = _FakePgEngine(lock_result=True)
    audit_session = _make_cleanup_session_double(audit_engine.events, fail_commit=True)
    monkeypatch.setattr(rr, "Session", lambda **_kwargs: audit_session)
    monkeypatch.setattr(
        rr,
        "run_retention_cleanup",
        lambda *_args, **_kwargs: rr.RetentionRunSummary(dry_run=False),
    )
    monkeypatch.setattr(rr, "record_audit_event", lambda *_args, **_kwargs: None)
    with pytest.raises(RuntimeError, match="audit commit failure"):
        rr.execute_retention_cli(dry_run=False, cfg=cfg, engine=audit_engine)
    assert ("pg_advisory_unlock", "phys-lock-conn-1") in audit_engine.events
    assert audit_engine.lock_conn.closed is True

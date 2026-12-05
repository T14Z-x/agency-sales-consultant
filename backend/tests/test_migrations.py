"""Unit tests for safe SQL migration runner (ledger, checksums, advisory lock, baseline, dry-run)."""

from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import re
import threading
import time
from typing import Any

import pytest

import run_migrations as rm


class _FakeDatabase:
    """Thread-safe in-memory PostgreSQL simulation with advisory lock and transactional rollback."""

    def __init__(self) -> None:
        self.advisory_lock = threading.Lock()
        self.lock_acquisitions = 0
        self.lock_releases = 0
        self.ledger_exists = False
        self.ledger: dict[str, str] = {}
        self.applied_sql: list[str] = []
        self.tables: set[str] = set()
        self.columns: set[tuple[str, str]] = set()
        self.indexes: set[str] = set()
        self.fail_on_substring: str | None = None
        self.delay_on_sql_seconds: float = 0.0

    def populate_complete_schema(self) -> None:
        for sig in rm.BASELINE_SIGNATURES.values():
            self.tables.update(sig.tables)
            self.columns.update(sig.columns)
            self.indexes.update(sig.indexes)


class _FakeCursor:
    def __init__(self, conn: _FakeConnection) -> None:
        self._conn = conn
        self._rows: list[tuple[Any, ...]] = []

    def __enter__(self) -> _FakeCursor:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        return None

    def execute(self, sql: str, params: tuple[Any, ...] | None = None) -> None:
        normalized = " ".join(sql.strip().split())
        db = self._conn.db
        state = self._conn.tx_state

        if normalized.startswith("SELECT pg_advisory_lock("):
            db.advisory_lock.acquire()
            db.lock_acquisitions += 1
            self._conn.holds_lock = True
            self._rows = [(None,)]
            return

        if normalized.startswith("SELECT pg_advisory_unlock("):
            if self._conn.holds_lock:
                self._conn.holds_lock = False
                db.lock_releases += 1
                db.advisory_lock.release()
            self._rows = [(True,)]
            return

        if "to_regclass('schema_migrations')" in normalized:
            exists = state["ledger_exists"] if state is not None else db.ledger_exists
            self._rows = [("schema_migrations",)] if exists else [(None,)]
            return

        if "CREATE TABLE IF NOT EXISTS schema_migrations" in normalized:
            target = state if state is not None else self._conn._live_dict()
            target["ledger_exists"] = True
            return

        if "SELECT filename, checksum_sha256 FROM schema_migrations" in normalized:
            ledger = state["ledger"] if state is not None else db.ledger
            self._rows = sorted(ledger.items())
            return

        if "INSERT INTO schema_migrations" in normalized:
            assert params is not None
            filename, checksum = str(params[0]), str(params[1])
            target = state if state is not None else self._conn._live_dict()
            target["ledger"][filename] = checksum
            return

        if "FROM information_schema.tables" in normalized:
            self._rows = [(t,) for t in sorted(db.tables)]
            return

        if "FROM information_schema.columns" in normalized:
            self._rows = sorted(db.columns)
            return

        if "FROM pg_indexes" in normalized:
            self._rows = [(idx,) for idx in sorted(db.indexes)]
            return

        # Migration SQL execution
        if db.delay_on_sql_seconds > 0:
            time.sleep(db.delay_on_sql_seconds)
        if db.fail_on_substring and db.fail_on_substring in sql:
            raise RuntimeError(f"Simulated SQL failure on: {db.fail_on_substring}")

        target = state if state is not None else self._conn._live_dict()
        target["applied_sql"].append(sql)

    def fetchone(self) -> tuple[Any, ...] | None:
        return self._rows[0] if self._rows else None

    def fetchall(self) -> list[tuple[Any, ...]]:
        return list(self._rows)


class _FakeConnection:
    def __init__(self, db: _FakeDatabase) -> None:
        self.db = db
        self.closed = False
        self.holds_lock = False
        self.tx_state: dict[str, Any] | None = None

    def _live_dict(self) -> dict[str, Any]:
        return {
            "ledger_exists": self.db.ledger_exists,
            "ledger": self.db.ledger,
            "applied_sql": self.db.applied_sql,
        }

    def __enter__(self) -> _FakeConnection:
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        if self.holds_lock:
            self.holds_lock = False
            self.db.lock_releases += 1
            self.db.advisory_lock.release()
        self.closed = True

    def cursor(self) -> _FakeCursor:
        return _FakeCursor(self)

    def commit(self) -> None:
        return None

    def rollback(self) -> None:
        self.tx_state = None

    @contextmanager
    def transaction(self):
        snapshot = {
            "ledger_exists": self.db.ledger_exists,
            "ledger": dict(self.db.ledger),
            "applied_sql": list(self.db.applied_sql),
        }
        self.tx_state = snapshot
        try:
            yield
        except Exception:
            self.tx_state = None
            raise
        else:
            self.db.ledger_exists = snapshot["ledger_exists"]
            self.db.ledger = snapshot["ledger"]
            self.db.applied_sql = snapshot["applied_sql"]
            self.tx_state = None


def _patch_psycopg(monkeypatch, fake_db: _FakeDatabase) -> None:
    monkeypatch.setattr(rm.psycopg, "connect", lambda _url: _FakeConnection(fake_db))


def test_first_run_creates_ledger_applies_migrations_and_repeat_is_noop(
    tmp_path: Path, monkeypatch
):
    (tmp_path / "001_init.sql").write_text("CREATE TABLE a (id INT);", encoding="utf-8")
    (tmp_path / "002_next.sql").write_text("CREATE TABLE b (id INT);", encoding="utf-8")
    fake_db = _FakeDatabase()
    _patch_psycopg(monkeypatch, fake_db)

    first = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        migrations_path=tmp_path,
    )
    assert first.lock_acquired is True
    assert first.applied == ["001_init.sql", "002_next.sql"]
    assert first.already_applied == []
    assert fake_db.ledger_exists is True
    assert set(fake_db.ledger.keys()) == {"001_init.sql", "002_next.sql"}
    assert fake_db.lock_acquisitions == 1
    assert fake_db.lock_releases == 1

    second = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        migrations_path=tmp_path,
    )
    assert second.applied == []
    assert second.already_applied == ["001_init.sql", "002_next.sql"]
    assert len(fake_db.applied_sql) == 2
    assert fake_db.lock_acquisitions == 2
    assert fake_db.lock_releases == 2


def test_checksum_mismatch_aborts_before_applying_pending_migrations(
    tmp_path: Path, monkeypatch
):
    mig1 = tmp_path / "001_init.sql"
    mig1.write_text("CREATE TABLE a (id INT);", encoding="utf-8")
    fake_db = _FakeDatabase()
    _patch_psycopg(monkeypatch, fake_db)

    rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        migrations_path=tmp_path,
    )

    # Mutate already-applied migration and add a new pending one
    mig1.write_text("CREATE TABLE a (id BIGINT);", encoding="utf-8")
    (tmp_path / "002_next.sql").write_text("CREATE TABLE b (id INT);", encoding="utf-8")

    with pytest.raises(rm.ChecksumMismatchError, match="001_init.sql"):
        rm.run_migrations(
            database_url="postgresql+psycopg://u:p@db.internal:5432/app",
            migrations_path=tmp_path,
        )

    assert "002_next.sql" not in fake_db.ledger
    assert fake_db.lock_acquisitions == fake_db.lock_releases == 2


def test_failed_migration_rolls_back_and_preserves_earlier_migrations(
    tmp_path: Path, monkeypatch
):
    (tmp_path / "001_ok.sql").write_text("CREATE TABLE ok_tbl (id INT);", encoding="utf-8")
    (tmp_path / "002_fail.sql").write_text("BROKEN_SQL_STATEMENT;", encoding="utf-8")
    (tmp_path / "003_later.sql").write_text("CREATE TABLE later_tbl (id INT);", encoding="utf-8")

    fake_db = _FakeDatabase()
    fake_db.fail_on_substring = "BROKEN_SQL_STATEMENT"
    _patch_psycopg(monkeypatch, fake_db)

    with pytest.raises(RuntimeError, match="BROKEN_SQL_STATEMENT"):
        rm.run_migrations(
            database_url="postgresql+psycopg://u:p@db.internal:5432/app",
            migrations_path=tmp_path,
        )

    assert "001_ok.sql" in fake_db.ledger
    assert "002_fail.sql" not in fake_db.ledger
    assert "003_later.sql" not in fake_db.ledger
    assert len(fake_db.applied_sql) == 1
    assert fake_db.lock_acquisitions == fake_db.lock_releases == 1

    # Recover after fixing 002_fail.sql
    fake_db.fail_on_substring = None
    (tmp_path / "002_fail.sql").write_text("CREATE TABLE fixed_tbl (id INT);", encoding="utf-8")
    recovered = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        migrations_path=tmp_path,
    )
    assert recovered.already_applied == ["001_ok.sql"]
    assert recovered.applied == ["002_fail.sql", "003_later.sql"]


def test_concurrent_runners_serialize_via_advisory_lock(tmp_path: Path, monkeypatch):
    (tmp_path / "001_init.sql").write_text("CREATE TABLE a (id INT);", encoding="utf-8")
    (tmp_path / "002_next.sql").write_text("CREATE TABLE b (id INT);", encoding="utf-8")

    fake_db = _FakeDatabase()
    fake_db.delay_on_sql_seconds = 0.05
    _patch_psycopg(monkeypatch, fake_db)

    results: list[rm.MigrationRunResult] = []
    errors: list[Exception] = []

    def worker() -> None:
        try:
            results.append(
                rm.run_migrations(
                    database_url="postgresql+psycopg://u:p@db.internal:5432/app",
                    migrations_path=tmp_path,
                )
            )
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
    assert applied_counts == [0, 2]
    assert len(fake_db.applied_sql) == 2
    assert fake_db.lock_acquisitions == fake_db.lock_releases == 2


def test_dry_run_makes_zero_schema_or_ledger_changes(tmp_path: Path, monkeypatch):
    (tmp_path / "001_init.sql").write_text("CREATE TABLE a (id INT);", encoding="utf-8")
    fake_db = _FakeDatabase()
    _patch_psycopg(monkeypatch, fake_db)

    dry = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        migrations_path=tmp_path,
        dry_run=True,
    )
    assert dry.dry_run is True
    assert dry.lock_acquired is True
    assert dry.pending == ["001_init.sql"]
    assert dry.applied == []
    assert fake_db.ledger_exists is False
    assert fake_db.ledger == {}
    assert fake_db.applied_sql == []
    assert fake_db.lock_acquisitions == fake_db.lock_releases == 1


def test_baseline_existing_adopts_complete_schema_and_refuses_second_baseline(monkeypatch):
    fake_db = _FakeDatabase()
    fake_db.populate_complete_schema()
    _patch_psycopg(monkeypatch, fake_db)

    result = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
        baseline_existing=True,
    )
    assert result.lock_acquired is True
    assert len(result.baselined) == len(rm.BASELINE_SIGNATURES)
    assert fake_db.ledger_exists is True
    assert len(fake_db.ledger) == len(rm.BASELINE_SIGNATURES)
    assert fake_db.applied_sql == []

    # Second --baseline-existing must be refused now that ledger has entries
    with pytest.raises(rm.BaselineVerificationError, match="already contains schema_migrations"):
        rm.run_migrations(
            database_url="postgresql+psycopg://u:p@db.internal:5432/app",
            baseline_existing=True,
        )


def test_baseline_existing_refuses_partially_migrated_database(monkeypatch):
    fake_db = _FakeDatabase()
    fake_db.populate_complete_schema()
    # Remove one column from migration 017 to simulate a partially migrated DB
    fake_db.columns.remove(("messages", "processing_lease_token"))
    _patch_psycopg(monkeypatch, fake_db)

    with pytest.raises(rm.BaselineVerificationError, match="messages.processing_lease_token"):
        rm.run_migrations(
            database_url="postgresql+psycopg://u:p@db.internal:5432/app",
            baseline_existing=True,
        )

    assert fake_db.ledger_exists is False
    assert fake_db.ledger == {}


def test_cli_main_does_not_leak_database_credentials(monkeypatch, capsys):
    secret_url = "postgresql+psycopg://prod_user:TopSecretPass99@db.internal:5432/prod_db"
    monkeypatch.setattr(rm.settings, "database_url", secret_url)

    def _boom(_url):
        raise rm.MigrationError("Connection check failed")

    monkeypatch.setattr(rm.psycopg, "connect", _boom)
    code = rm.main(["--dry-run"])
    captured = capsys.readouterr()
    assert code == 1
    assert "TopSecretPass99" not in captured.out
    assert "TopSecretPass99" not in captured.err


def test_all_repository_migrations_have_baseline_signatures_and_are_transaction_safe():
    real_files = rm.discover_migrations(rm.MIGRATIONS_PATH)
    assert len(real_files) == len(rm.BASELINE_SIGNATURES)
    assert len(real_files) >= 19
    for path in real_files:
        assert path.name in rm.BASELINE_SIGNATURES, f"Missing BASELINE_SIGNATURES for {path.name}"
        sql = "\n".join(
            line
            for line in path.read_text(encoding="utf-8").splitlines()
            if not line.strip().startswith("--")
        )
        assert not re.search(r"\bCONCURRENTLY\b", sql, re.I)
        assert not re.search(r"\bVACUUM\b", sql, re.I)
        assert not re.search(r"^\s*(BEGIN|COMMIT|ROLLBACK)\b", sql, re.I | re.M)


def test_migration_019_applies_creates_partial_index_and_verifies_baseline(monkeypatch):
    from sqlalchemy import create_engine, inspect, text
    from app.database import Base
    import app.models  # noqa: F401

    mig_019 = rm.MIGRATIONS_PATH / "019_add_ai_usage_conversation_index.sql"
    assert mig_019.is_file()
    sig_019 = rm.BASELINE_SIGNATURES["019_add_ai_usage_conversation_index.sql"]
    assert sig_019.indexes == ("idx_ai_usage_logs_conversation_status",)
    assert sig_019.tables == ()
    assert sig_019.columns == ()

    # 1. Verify runner applies 019 onto an existing 001..018 ledgered DB cleanly
    fake_db = _FakeDatabase()
    fake_db.ledger_exists = True
    for path in rm.discover_migrations(rm.MIGRATIONS_PATH):
        if path.name != "019_add_ai_usage_conversation_index.sql":
            fake_db.ledger[path.name] = rm.compute_checksum(
                path.read_text(encoding="utf-8")
            )
    _patch_psycopg(monkeypatch, fake_db)

    res = rm.run_migrations(
        database_url="postgresql+psycopg://u:p@db.internal:5432/app",
    )
    assert res.applied == ["019_add_ai_usage_conversation_index.sql"]
    assert "019_add_ai_usage_conversation_index.sql" in fake_db.ledger
    assert len(fake_db.applied_sql) == 1
    assert "idx_ai_usage_logs_conversation_status" in fake_db.applied_sql[0]

    # 2. Verify --baseline-existing rejects a DB missing migration 019's index
    incomplete_db = _FakeDatabase()
    incomplete_db.populate_complete_schema()
    incomplete_db.indexes.remove("idx_ai_usage_logs_conversation_status")
    _patch_psycopg(monkeypatch, incomplete_db)

    with pytest.raises(
        rm.BaselineVerificationError,
        match="idx_ai_usage_logs_conversation_status",
    ):
        rm.run_migrations(
            database_url="postgresql+psycopg://u:p@db.internal:5432/app",
            baseline_existing=True,
        )

    # 3. Verify SQL DDL execution and ORM metadata index creation on real SQLite engine
    sql_engine = create_engine("sqlite://")
    try:
        with sql_engine.begin() as conn:
            conn.execute(
                text(
                    "CREATE TABLE ai_usage_logs ("
                    "id VARCHAR(64) PRIMARY KEY, "
                    "conversation_id VARCHAR(64), "
                    "status VARCHAR(24) NOT NULL"
                    ")"
                )
            )
            conn.execute(text(mig_019.read_text(encoding="utf-8")))

        sql_indexes = {
            idx["name"]: idx for idx in inspect(sql_engine).get_indexes("ai_usage_logs")
        }
        assert "idx_ai_usage_logs_conversation_status" in sql_indexes
        assert sql_indexes["idx_ai_usage_logs_conversation_status"]["column_names"] == [
            "conversation_id",
            "status",
        ]
    finally:
        sql_engine.dispose()

    orm_engine = create_engine("sqlite://")
    try:
        Base.metadata.create_all(bind=orm_engine)
        orm_indexes = {
            idx["name"]: idx for idx in inspect(orm_engine).get_indexes("ai_usage_logs")
        }
        assert "idx_ai_usage_logs_conversation_status" in orm_indexes
        assert orm_indexes["idx_ai_usage_logs_conversation_status"]["column_names"] == [
            "conversation_id",
            "status",
        ]
    finally:
        orm_engine.dispose()

"""Tests for Phase 3C-2 configurable SQLAlchemy database connection pooling."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

from pydantic import ValidationError
import pytest
from sqlalchemy import text
from sqlalchemy.pool import QueuePool

from app.config import Settings
from app.database import (
    build_engine_kwargs,
    create_database_engine,
    get_db,
    isolated_session,
)
import app.database as database_module


def test_default_database_pool_settings(monkeypatch):
    for var in (
        "DB_POOL_SIZE",
        "DB_MAX_OVERFLOW",
        "DB_POOL_TIMEOUT_SECONDS",
        "DB_POOL_RECYCLE_SECONDS",
        "DB_POOL_PRE_PING",
    ):
        monkeypatch.delenv(var, raising=False)

    cfg = Settings(_env_file=None)
    assert cfg.db_pool_size == 5
    assert cfg.db_max_overflow == 10
    assert cfg.db_pool_timeout_seconds == 30
    assert cfg.db_pool_recycle_seconds == 1800
    assert cfg.db_pool_pre_ping is True


def test_custom_env_database_pool_settings(monkeypatch):
    monkeypatch.setenv("DB_POOL_SIZE", "12")
    monkeypatch.setenv("DB_MAX_OVERFLOW", "24")
    monkeypatch.setenv("DB_POOL_TIMEOUT_SECONDS", "45")
    monkeypatch.setenv("DB_POOL_RECYCLE_SECONDS", "900")
    monkeypatch.setenv("DB_POOL_PRE_PING", "false")

    cfg = Settings(_env_file=None)
    assert cfg.db_pool_size == 12
    assert cfg.db_max_overflow == 24
    assert cfg.db_pool_timeout_seconds == 45
    assert cfg.db_pool_recycle_seconds == 900
    assert cfg.db_pool_pre_ping is False


@pytest.mark.parametrize(
    ("field_name", "bad_value"),
    [
        ("db_pool_size", 0),
        ("db_pool_size", 101),
        ("db_max_overflow", -1),
        ("db_max_overflow", 201),
        ("db_pool_timeout_seconds", 4),
        ("db_pool_timeout_seconds", 121),
        ("db_pool_recycle_seconds", 59),
        ("db_pool_recycle_seconds", 86401),
    ],
)
def test_invalid_database_pool_settings_rejected(field_name: str, bad_value: int):
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **{field_name: bad_value})


def test_postgresql_engine_receives_configured_queue_pool_settings():
    cfg = Settings(
        _env_file=None,
        database_url="postgresql+psycopg://user:pass@db.internal:5432/ai_sales",
        db_pool_size=8,
        db_max_overflow=16,
        db_pool_timeout_seconds=40,
        db_pool_recycle_seconds=1200,
        db_pool_pre_ping=True,
    )
    kwargs = build_engine_kwargs(cfg.database_url, cfg)
    assert kwargs == {
        "pool_pre_ping": True,
        "pool_size": 8,
        "max_overflow": 16,
        "pool_timeout": 40,
        "pool_recycle": 1200,
    }

    pg_engine = create_database_engine(cfg.database_url, cfg)
    try:
        assert isinstance(pg_engine.pool, QueuePool)
        assert pg_engine.pool.size() == 8
        assert pg_engine.pool._max_overflow == 16
        assert pg_engine.pool._timeout == 40
        assert pg_engine.pool._recycle == 1200
        assert pg_engine.pool._pre_ping is True
    finally:
        pg_engine.dispose()


def test_sqlite_engine_omits_queue_pool_kwargs_and_works(tmp_path: Path):
    cfg = Settings(
        _env_file=None,
        db_pool_size=8,
        db_max_overflow=16,
        db_pool_timeout_seconds=40,
        db_pool_recycle_seconds=1200,
        db_pool_pre_ping=True,
    )
    for url in ("sqlite:///:memory:", f"sqlite:///{tmp_path / 'pool_test.db'}"):
        kwargs = build_engine_kwargs(url, cfg)
        assert kwargs == {"pool_pre_ping": True}
        assert "pool_size" not in kwargs
        assert "max_overflow" not in kwargs
        assert "pool_timeout" not in kwargs
        assert "pool_recycle" not in kwargs

        sqlite_engine = create_database_engine(url, cfg)
        try:
            with sqlite_engine.connect() as conn:
                assert conn.execute(text("SELECT 1")).scalar_one() == 1
        finally:
            sqlite_engine.dispose()


def test_get_db_closes_session_on_success_and_exception(monkeypatch):
    mock_session = MagicMock()
    monkeypatch.setattr(database_module, "SessionLocal", lambda: mock_session)

    gen = get_db()
    yielded = next(gen)
    assert yielded is mock_session
    with pytest.raises(StopIteration):
        next(gen)
    mock_session.close.assert_called_once()

    mock_session_err = MagicMock()
    monkeypatch.setattr(database_module, "SessionLocal", lambda: mock_session_err)
    gen_err = get_db()
    assert next(gen_err) is mock_session_err
    with pytest.raises(RuntimeError, match="boom"):
        gen_err.throw(RuntimeError("boom"))
    mock_session_err.close.assert_called_once()


def test_isolated_session_rolls_back_and_closes_on_exception(tmp_path: Path):
    sqlite_engine = create_database_engine(f"sqlite:///{tmp_path / 'iso.db'}")
    try:
        with sqlite_engine.begin() as conn:
            conn.execute(text("CREATE TABLE items (id INTEGER PRIMARY KEY)"))

        caller_session = database_module.Session(bind=sqlite_engine)
        try:
            with pytest.raises(RuntimeError, match="abort"):
                with isolated_session(caller_session) as iso_db:
                    iso_db.execute(text("INSERT INTO items (id) VALUES (1)"))
                    raise RuntimeError("abort")

            with sqlite_engine.connect() as check_conn:
                count = check_conn.execute(text("SELECT COUNT(*) FROM items")).scalar_one()
                assert count == 0
        finally:
            caller_session.close()
    finally:
        sqlite_engine.dispose()

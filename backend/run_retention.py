"""Standalone CLI for scheduled data-retention cleanup (Step 3C-3).

Reuses app.retention.run_retention_cleanup() without duplicating any retention
business logic.

Usage:
  python run_retention.py                    # Dry-run by default (no deletions)
  python run_retention.py --dry-run          # Explicit dry-run
  python run_retention.py --execute          # Execute bounded retention cleanup
  python run_retention.py --execute --batch-size 100

Exit codes:
  0  Success
  1  Runtime or database execution error
  2  Invalid CLI arguments or invalid configuration
  3  Lock contention (another retention cleanup run is already active)
"""

from __future__ import annotations

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys

# Allow direct execution via `python backend/run_retention.py` or `python run_retention.py`.
BACKEND_DIR = Path(__file__).resolve().parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import Connection, Engine, text
from sqlalchemy.orm import Session

from app.admin_auth import record_audit_event
from app.config import Settings, settings, validate_production_settings
from app.database import create_database_engine
from app.retention import RetentionRunSummary, run_retention_cleanup

# Distinct from backend/run_migrations.py ADVISORY_LOCK_KEY (7184920351624839).
RETENTION_ADVISORY_LOCK_KEY = 7184920351624840
DEFAULT_BATCH_SIZE = 100
MIN_BATCH_SIZE = 1
MAX_BATCH_SIZE = 1000

EXIT_SUCCESS = 0
EXIT_RUNTIME_ERROR = 1
EXIT_CONFIG_ERROR = 2
EXIT_LOCK_CONTENTION = 3


class RetentionConfigError(ValueError):
    """Raised when CLI arguments or database/production settings are invalid."""


class RetentionLockContentionError(RuntimeError):
    """Raised when another retention cleanup process already holds the advisory lock."""


def _is_postgresql_engine(engine: Engine) -> bool:
    dialect = getattr(engine, "dialect", None)
    return getattr(dialect, "name", "") == "postgresql"


def _try_acquire_advisory_lock(lock_conn: Connection) -> bool:
    """Acquire the session-level advisory lock on a dedicated pinned Connection.

    Committing on a Connection ends the transaction (avoiding idle-in-transaction)
    while keeping the physical DBAPI connection checked out and pinned until
    lock_conn.close().
    """
    acquired = bool(
        lock_conn.execute(
            text("SELECT pg_try_advisory_lock(:lock_key)"),
            {"lock_key": RETENTION_ADVISORY_LOCK_KEY},
        ).scalar()
    )
    lock_conn.commit()
    return acquired


def _release_advisory_lock(lock_conn: Connection) -> None:
    """Release the session-level advisory lock on the exact same pinned Connection."""
    try:
        try:
            lock_conn.rollback()
        except Exception:
            pass
        lock_conn.execute(
            text("SELECT pg_advisory_unlock(:lock_key)"),
            {"lock_key": RETENTION_ADVISORY_LOCK_KEY},
        )
        lock_conn.commit()
    except Exception:
        # Session-level advisory locks are automatically released on disconnect;
        # never mask an earlier retention execution exception.
        pass


def validate_retention_config(cfg: Settings | None = None) -> None:
    """Validate database and production settings without ever leaking secrets."""
    active = settings if cfg is None else cfg
    if not (active.database_url or "").strip():
        raise RetentionConfigError("DATABASE_URL is not configured.")
    try:
        validate_production_settings(active)
    except ValueError as exc:
        raise RetentionConfigError(str(exc)) from exc


def execute_retention_cli(
    *,
    dry_run: bool = True,
    batch_size: int = DEFAULT_BATCH_SIZE,
    cfg: Settings | None = None,
    engine: Engine | None = None,
) -> RetentionRunSummary:
    """Run retention cleanup under a dedicated pinned PostgreSQL advisory lock."""
    if not isinstance(batch_size, int) or not (MIN_BATCH_SIZE <= batch_size <= MAX_BATCH_SIZE):
        raise RetentionConfigError(
            f"--batch-size must be an integer between {MIN_BATCH_SIZE} and {MAX_BATCH_SIZE}."
        )

    active = settings if cfg is None else cfg
    validate_retention_config(active)

    owns_engine = engine is None
    active_engine = (
        create_database_engine(active.database_url, active) if owns_engine else engine
    )
    assert active_engine is not None

    try:
        use_pg_lock = _is_postgresql_engine(active_engine)
        if use_pg_lock:
            with active_engine.connect() as lock_conn:
                lock_acquired = _try_acquire_advisory_lock(lock_conn)
                if not lock_acquired:
                    raise RetentionLockContentionError(
                        "Another retention cleanup run is already active; exiting without changes."
                    )
                try:
                    return _run_cleanup_and_audit(
                        active_engine,
                        dry_run=dry_run,
                        batch_size=batch_size,
                    )
                finally:
                    _release_advisory_lock(lock_conn)

        return _run_cleanup_and_audit(
            active_engine,
            dry_run=dry_run,
            batch_size=batch_size,
        )
    finally:
        if owns_engine:
            active_engine.dispose()


def _run_cleanup_and_audit(
    active_engine: Engine,
    *,
    dry_run: bool,
    batch_size: int,
) -> RetentionRunSummary:
    """Run retention cleanup and audit logging on a separate pooled Session."""
    db = Session(bind=active_engine, autocommit=False, autoflush=False)
    try:
        summary = run_retention_cleanup(db, dry_run=dry_run, batch_size=batch_size)
        record_audit_event(
            db,
            actor_user_id=None,
            action="retention.run.cli",
            entity_type="retention",
            entity_id="policy",
            metadata={
                "dry_run": summary.dry_run,
                "batch_size": batch_size,
                "orphan_uploads_deleted": summary.orphan_uploads_deleted,
                "expired_visitor_sessions_deleted": summary.expired_visitor_sessions_deleted,
                "expired_admin_sessions_deleted": summary.expired_admin_sessions_deleted,
                "inactive_conversations_deleted": summary.inactive_conversations_deleted,
                "pending_storage_deletions": summary.pending_storage_deletions,
                "storage_deletions_completed": summary.storage_deletions_completed,
                "storage_deletions_failed": summary.storage_deletions_failed,
            },
        )
        db.commit()
        return summary
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
        raise
    finally:
        db.close()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Run bounded AI Sales Consultant data-retention cleanup safely. "
            "Defaults to --dry-run; pass --execute to perform deletions."
        )
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Simulate retention cleanup without deleting any rows or files (default).",
    )
    parser.add_argument(
        "--execute",
        action="store_true",
        help="Explicitly execute retention cleanup deletions.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=(
            f"Maximum records per cleanup stage ({MIN_BATCH_SIZE}-{MAX_BATCH_SIZE}; "
            f"default: {DEFAULT_BATCH_SIZE})."
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.dry_run and args.execute:
        print(
            "ERROR: Conflicting flags: specify either --dry-run or --execute, not both.",
            file=sys.stderr,
        )
        return EXIT_CONFIG_ERROR

    dry_run = not args.execute

    try:
        summary = execute_retention_cli(
            dry_run=dry_run,
            batch_size=args.batch_size,
        )
    except RetentionConfigError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return EXIT_CONFIG_ERROR
    except RetentionLockContentionError as exc:
        print(f"NOTICE: {exc}", file=sys.stderr)
        return EXIT_LOCK_CONTENTION
    except Exception as exc:
        print(f"ERROR: Retention cleanup failed ({type(exc).__name__}).", file=sys.stderr)
        return EXIT_RUNTIME_ERROR

    payload = {
        "status": "ok",
        "mode": "dry_run" if summary.dry_run else "execute",
        "batch_size": args.batch_size,
        "summary": asdict(summary),
    }
    print(json.dumps(payload, sort_keys=True))
    return EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())

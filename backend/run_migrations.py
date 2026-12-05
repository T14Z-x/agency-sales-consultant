"""Safe PostgreSQL SQL migration runner with ledger, checksums, and advisory locking.

Usage:
  python run_migrations.py                     # Apply all pending migrations
  python run_migrations.py --dry-run           # Inspect status without modifying DB
  python run_migrations.py --baseline-existing # Verify & adopt a complete pre-ledger DB

Safety guarantees:
  - Acquires a PostgreSQL session-level advisory lock before inspecting or applying.
  - Executes each unapplied migration and its schema_migrations insert atomically
    inside a single transaction; rolls back cleanly on any SQL error.
  - Verifies SHA-256 checksums of all previously applied migrations and aborts on
    mismatch rather than silently continuing.
  - Never prints database credentials or secrets.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import hashlib
from pathlib import Path
import sys
from typing import Any

import psycopg

from app.config import settings

MIGRATIONS_PATH = Path(__file__).resolve().parent / "migrations"
ADVISORY_LOCK_KEY = 7184920351624839

CREATE_LEDGER_SQL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    checksum_sha256 TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""


@dataclass(frozen=True)
class MigrationSignature:
    """Expected schema objects created by a migration for safe baseline adoption."""

    tables: tuple[str, ...] = ()
    columns: tuple[tuple[str, str], ...] = ()
    indexes: tuple[str, ...] = ()


# Exact schema signatures derived from backend/migrations/001..019.sql.
# Used exclusively by --baseline-existing to prove a pre-ledger database is
# complete before recording baseline entries.
BASELINE_SIGNATURES: dict[str, MigrationSignature] = {
    "001_create_conversations_and_messages.sql": MigrationSignature(
        tables=("conversations", "messages"),
        indexes=("idx_messages_conversation_id",),
    ),
    "002_add_message_sequence.sql": MigrationSignature(
        columns=(("messages", "sequence_no"),),
        indexes=("uq_messages_conversation_sequence",),
    ),
    "003_add_conversation_language.sql": MigrationSignature(
        columns=(("conversations", "preferred_language"),),
    ),
    "004_create_message_attachments.sql": MigrationSignature(
        tables=("message_attachments",),
        indexes=("idx_message_attachments_conversation_id",),
    ),
    "005_create_admin_auth_and_audit.sql": MigrationSignature(
        tables=("admin_users", "admin_sessions", "audit_logs"),
        indexes=("idx_admin_sessions_user_id", "idx_audit_logs_created_at"),
    ),
    "006_create_service_catalog.sql": MigrationSignature(
        tables=("service_catalog",),
    ),
    "007_create_leads_and_profiles.sql": MigrationSignature(
        tables=("leads", "profile_facts", "lead_notes"),
        indexes=("idx_profile_facts_lead_id", "idx_lead_notes_lead_id"),
    ),
    "008_expand_service_catalog_divisions.sql": MigrationSignature(
        columns=(
            ("service_catalog", "division"),
            ("leads", "recommended_services_json"),
        ),
    ),
    "009_create_knowledge_and_handoffs.sql": MigrationSignature(
        tables=("knowledge_documents", "handoff_requests"),
        indexes=(
            "idx_handoff_requests_status",
            "idx_handoff_requests_conversation_id",
        ),
    ),
    "010_create_visitor_sessions.sql": MigrationSignature(
        tables=("visitor_sessions",),
        columns=(("conversations", "visitor_session_id"),),
        indexes=(
            "idx_visitor_sessions_expires_at",
            "idx_conversations_visitor_session_id",
        ),
    ),
    "011_create_rate_limits_and_ai_usage.sql": MigrationSignature(
        tables=(
            "app_settings",
            "rate_limit_counters",
            "rate_limit_events",
            "ai_usage_logs",
        ),
        indexes=(
            "idx_rate_limit_counters_expires_at",
            "idx_rate_limit_events_created_at",
            "idx_ai_usage_logs_created_at",
            "idx_ai_usage_logs_status_lease",
            "idx_ai_usage_logs_session_created",
        ),
    ),
    "012_create_consent_and_privacy.sql": MigrationSignature(
        tables=("consent_records", "privacy_requests"),
        indexes=(
            "idx_consent_records_conversation_id",
            "idx_consent_records_visitor_session_id",
            "idx_consent_records_lead_id",
            "idx_privacy_requests_status",
            "idx_privacy_requests_conversation_id",
            "idx_privacy_requests_visitor_session_id",
        ),
    ),
    "013_create_storage_deletion_jobs.sql": MigrationSignature(
        tables=("storage_deletion_jobs",),
        indexes=("idx_storage_deletion_jobs_status_created",),
    ),
    "014_create_prompt_versions.sql": MigrationSignature(
        tables=("prompt_versions",),
        indexes=("idx_prompt_versions_style_status",),
    ),
    "015_enforce_single_published_prompt.sql": MigrationSignature(
        indexes=("uq_prompt_versions_one_published_per_style",),
    ),
    "016_add_admin_must_change_password.sql": MigrationSignature(
        columns=(("admin_users", "must_change_password"),),
    ),
    "017_add_message_turn_processing_state.sql": MigrationSignature(
        columns=(
            ("messages", "reply_to_message_id"),
            ("messages", "processing_status"),
            ("messages", "processing_lease_expires_at"),
            ("messages", "processing_lease_token"),
        ),
        indexes=(
            "uq_messages_reply_to_message_id",
            "ix_messages_processing_status_lease",
        ),
    ),
    "018_add_ai_config_and_conversation_caps.sql": MigrationSignature(
        tables=("ai_provider_credentials",),
    ),
    "019_add_ai_usage_conversation_index.sql": MigrationSignature(
        indexes=("idx_ai_usage_logs_conversation_status",),
    ),
}


class MigrationError(RuntimeError):
    """Base error for migration runner failures."""


class ChecksumMismatchError(MigrationError):
    """Raised when an already-applied migration file's SHA-256 differs from the ledger."""


class BaselineVerificationError(MigrationError):
    """Raised when an existing database cannot be safely baselined."""


@dataclass
class ChecksumMismatch:
    filename: str
    recorded_checksum: str
    current_checksum: str


@dataclass
class MigrationRunResult:
    dry_run: bool = False
    baseline_existing: bool = False
    lock_acquired: bool = False
    already_applied: list[str] = field(default_factory=list)
    applied: list[str] = field(default_factory=list)
    pending: list[str] = field(default_factory=list)
    baselined: list[str] = field(default_factory=list)
    mismatches: list[ChecksumMismatch] = field(default_factory=list)


def compute_checksum(sql_text: str) -> str:
    return hashlib.sha256(sql_text.encode("utf-8")).hexdigest()


def discover_migrations(migrations_path: Path = MIGRATIONS_PATH) -> list[Path]:
    return sorted(migrations_path.glob("*.sql"))


def _normalize_psycopg_url(database_url: str) -> str:
    return database_url.replace("postgresql+psycopg://", "postgresql://")


def _ledger_exists(conn: Any) -> bool:
    with conn.cursor() as cursor:
        cursor.execute("SELECT to_regclass('schema_migrations')")
        row = cursor.fetchone()
    return bool(row and row[0] is not None)


def _fetch_applied_ledger(conn: Any) -> dict[str, str]:
    with conn.cursor() as cursor:
        cursor.execute(
            "SELECT filename, checksum_sha256 FROM schema_migrations ORDER BY filename ASC"
        )
        rows = cursor.fetchall()
    return {str(filename): str(checksum) for filename, checksum in rows}


def _fetch_existing_schema_objects(
    conn: Any,
) -> tuple[set[str], set[tuple[str, str]], set[str]]:
    with conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT table_name
            FROM information_schema.tables
            WHERE table_schema = current_schema()
            """
        )
        tables = {str(row[0]) for row in cursor.fetchall()}

        cursor.execute(
            """
            SELECT table_name, column_name
            FROM information_schema.columns
            WHERE table_schema = current_schema()
            """
        )
        columns = {(str(row[0]), str(row[1])) for row in cursor.fetchall()}

        cursor.execute(
            """
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = current_schema()
            """
        )
        indexes = {str(row[0]) for row in cursor.fetchall()}

    return tables, columns, indexes


def verify_existing_schema_for_baseline(
    conn: Any,
    migration_files: list[Path],
) -> None:
    """Verify every expected migration signature exists before recording a baseline.

    Refuses partially migrated, empty, or unrecognized schemas.
    """
    unknown_files = [
        path.name for path in migration_files if path.name not in BASELINE_SIGNATURES
    ]
    if unknown_files:
        raise BaselineVerificationError(
            "Cannot baseline database because these migration files lack verified "
            f"schema signatures: {', '.join(unknown_files)}"
        )

    tables, columns, indexes = _fetch_existing_schema_objects(conn)
    missing: list[str] = []

    for path in migration_files:
        sig = BASELINE_SIGNATURES[path.name]
        for table in sig.tables:
            if table not in tables:
                missing.append(f"{path.name}: missing table '{table}'")
        for table, column in sig.columns:
            if (table, column) not in columns:
                missing.append(f"{path.name}: missing column '{table}.{column}'")
        for index in sig.indexes:
            if index not in indexes:
                missing.append(f"{path.name}: missing index '{index}'")

    if missing:
        preview = "; ".join(missing[:10])
        suffix = f" (+{len(missing) - 10} more)" if len(missing) > 10 else ""
        raise BaselineVerificationError(
            "Cannot baseline existing database: schema is incomplete or partially "
            f"migrated ({len(missing)} missing object(s)): {preview}{suffix}"
        )


def _acquire_advisory_lock(conn: Any) -> None:
    with conn.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_lock(%s)", (ADVISORY_LOCK_KEY,))
    conn.commit()


def _release_advisory_lock(conn: Any) -> None:
    try:
        if getattr(conn, "closed", False):
            return
        # Ensure we are not inside an aborted transaction before unlocking.
        try:
            conn.rollback()
        except Exception:
            pass
        with conn.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_unlock(%s)", (ADVISORY_LOCK_KEY,))
        conn.commit()
    except Exception:
        # Session-level advisory locks are automatically released when the
        # connection closes; never mask an earlier migration exception.
        pass


def run_migrations(
    *,
    database_url: str | None = None,
    migrations_path: Path | None = None,
    dry_run: bool = False,
    baseline_existing: bool = False,
) -> MigrationRunResult:
    """Apply pending SQL migrations safely using a ledger, checksums, and advisory lock."""
    target_url = (settings.database_url if database_url is None else database_url).strip()
    if not target_url:
        raise MigrationError("DATABASE_URL is not configured.")

    mig_dir = MIGRATIONS_PATH if migrations_path is None else migrations_path
    migration_files = discover_migrations(mig_dir)
    result = MigrationRunResult(
        dry_run=dry_run,
        baseline_existing=baseline_existing,
    )

    with psycopg.connect(_normalize_psycopg_url(target_url)) as conn:
        _acquire_advisory_lock(conn)
        result.lock_acquired = True
        try:
            ledger_present = _ledger_exists(conn)
            conn.commit()

            if baseline_existing:
                if ledger_present:
                    existing_ledger = _fetch_applied_ledger(conn)
                    conn.commit()
                    if existing_ledger:
                        raise BaselineVerificationError(
                            "Database already contains schema_migrations ledger entries "
                            f"({len(existing_ledger)} recorded). --baseline-existing is "
                            "only for unadopted pre-ledger databases."
                        )

                verify_existing_schema_for_baseline(conn, migration_files)
                conn.commit()

                if dry_run:
                    result.pending = [p.name for p in migration_files]
                    return result

                with conn.transaction():
                    with conn.cursor() as cursor:
                        cursor.execute(CREATE_LEDGER_SQL)
                        for path in migration_files:
                            checksum = compute_checksum(path.read_text(encoding="utf-8"))
                            cursor.execute(
                                """
                                INSERT INTO schema_migrations (filename, checksum_sha256)
                                VALUES (%s, %s)
                                """,
                                (path.name, checksum),
                            )
                            result.baselined.append(path.name)
                return result

            if not ledger_present:
                if not dry_run:
                    with conn.transaction():
                        with conn.cursor() as cursor:
                            cursor.execute(CREATE_LEDGER_SQL)
                    applied_ledger: dict[str, str] = {}
                else:
                    applied_ledger = {}
            else:
                applied_ledger = _fetch_applied_ledger(conn)
                conn.commit()

            # Verify checksums for all previously applied migrations before applying anything.
            for path in migration_files:
                sql_text = path.read_text(encoding="utf-8")
                current_checksum = compute_checksum(sql_text)
                if path.name in applied_ledger:
                    result.already_applied.append(path.name)
                    recorded = applied_ledger[path.name]
                    if recorded != current_checksum:
                        result.mismatches.append(
                            ChecksumMismatch(
                                filename=path.name,
                                recorded_checksum=recorded,
                                current_checksum=current_checksum,
                            )
                        )
                else:
                    result.pending.append(path.name)

            if dry_run:
                return result

            if result.mismatches:
                details = ", ".join(m.filename for m in result.mismatches)
                raise ChecksumMismatchError(
                    "Migration checksum mismatch detected for already-applied "
                    f"migration(s): {details}. Aborting without applying pending migrations."
                )

            # Apply each pending migration atomically inside its own transaction.
            pending_set = set(result.pending)
            for path in migration_files:
                if path.name not in pending_set:
                    continue
                sql_text = path.read_text(encoding="utf-8")
                checksum = compute_checksum(sql_text)
                with conn.transaction():
                    with conn.cursor() as cursor:
                        cursor.execute(sql_text)
                        cursor.execute(
                            """
                            INSERT INTO schema_migrations (filename, checksum_sha256)
                            VALUES (%s, %s)
                            """,
                            (path.name, checksum),
                        )
                result.applied.append(path.name)

            result.pending = []
            return result
        finally:
            _release_advisory_lock(conn)


def _format_summary(result: MigrationRunResult) -> str:
    lines = [
        f"Migration lock acquired: {'yes' if result.lock_acquired else 'no'}",
        f"Mode: {'dry-run' if result.dry_run else ('baseline-existing' if result.baseline_existing else 'apply')}",
        f"Already applied: {len(result.already_applied)}",
    ]
    if result.baseline_existing:
        if result.dry_run:
            lines.append(
                f"Verified existing schema; would baseline {len(result.pending)} migration(s)."
            )
        else:
            lines.append(
                f"Verified existing schema; baselined {len(result.baselined)} migration(s)."
            )
    elif result.dry_run:
        lines.append(f"Pending: {len(result.pending)}")
        for name in result.pending:
            lines.append(f"  - pending: {name}")
        lines.append(f"Checksum mismatches: {len(result.mismatches)}")
        for mismatch in result.mismatches:
            lines.append(f"  - mismatch: {mismatch.filename}")
    else:
        lines.append(f"Applied: {len(result.applied)}")
        for name in result.applied:
            lines.append(f"  - applied: {name}")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Apply PostgreSQL SQL migrations with ledger, checksums, and advisory locking."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Inspect applied/pending migrations and checksums without modifying the database.",
    )
    parser.add_argument(
        "--baseline-existing",
        action="store_true",
        help="Verify an existing pre-ledger database schema and record all verified migrations.",
    )
    args = parser.parse_args(argv)

    try:
        result = run_migrations(
            dry_run=args.dry_run,
            baseline_existing=args.baseline_existing,
        )
    except MigrationError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    print(_format_summary(result))
    if result.dry_run and result.mismatches:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Prepare the isolated PostgreSQL 16 test DB (127.0.0.1:5433/ai_sales_test) for Phase 2C-1.

Performs strict safety validation before touching anything:
  1. Verifies DATABASE_URL targets ONLY 127.0.0.1:5433/ai_sales_test.
  2. Verifies UPLOAD_DIR resides inside /tmp/.
  3. Runs SQL migrations twice to prove idempotency (INT-01).
  4. Resets disposable test tables and seeds synthetic Admin + Operator accounts
     without ever printing passwords or secrets.
"""

from __future__ import annotations

import os
import shutil
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))


def validate_safe_target() -> tuple[str, Path]:
    db_url = os.environ.get("DATABASE_URL", "").strip()
    parsed = urlparse(db_url)
    if (
        not db_url.startswith("postgresql")
        or parsed.hostname != "127.0.0.1"
        or parsed.port != 5433
        or parsed.path.lstrip("/") != "ai_sales_test"
    ):
        raise SystemExit(
            "SAFETY ABORT: DATABASE_URL must strictly point to "
            "127.0.0.1:5433/ai_sales_test (never port 5432 or any other DB)."
        )

    upload_dir = Path(os.environ.get("UPLOAD_DIR", "/tmp/ai_sales_e2e_uploads")).resolve()
    if not str(upload_dir).startswith("/tmp/"):
        raise SystemExit("SAFETY ABORT: UPLOAD_DIR must be inside /tmp/.")

    return db_url, upload_dir


def main() -> None:
    db_url, upload_dir = validate_safe_target()

    # Reset isolated temporary upload directory only.
    if upload_dir.exists():
        shutil.rmtree(upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)

    # Verify migrations apply cleanly and are idempotent on a second pass (INT-01).
    from run_migrations import run_migrations

    run_migrations()
    run_migrations()

    # Truncate disposable tables in ai_sales_test and seed synthetic test users.
    import psycopg

    with psycopg.connect(db_url.replace("postgresql+psycopg://", "postgresql://")) as conn:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT tablename
                FROM pg_tables
                WHERE schemaname = 'public'
                """
            )
            tables = [row[0] for row in cur.fetchall()]
            if tables:
                quoted = ", ".join(f'"{t}"' for t in tables)
                cur.execute(f"TRUNCATE TABLE {quoted} RESTART IDENTITY CASCADE")

    from app.admin_auth import hash_password
    from app.database import SessionLocal
    from app.models import AdminUser

    admin_email = os.environ.get("E2E_ADMIN_EMAIL", "e2e-admin@test.local")
    admin_password = os.environ.get("E2E_ADMIN_PASSWORD", "E2EAdminPass123!")
    operator_email = os.environ.get("E2E_OPERATOR_EMAIL", "e2e-operator@test.local")
    operator_password = os.environ.get("E2E_OPERATOR_PASSWORD", "E2EOperatorPass123!")

    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id=uuid.uuid4().hex,
                    email=admin_email,
                    password_hash=hash_password(admin_password),
                    full_name="Synthetic E2E Admin",
                    role="admin",
                    is_active=True,
                    must_change_password=False,
                    created_at=now,
                ),
                AdminUser(
                    id=uuid.uuid4().hex,
                    email=operator_email,
                    password_hash=hash_password(operator_password),
                    full_name="Synthetic E2E Operator",
                    role="operator",
                    is_active=True,
                    must_change_password=False,
                    created_at=now,
                ),
            ]
        )
        db.commit()

    print("Prepared isolated ai_sales_test DB on 127.0.0.1:5433 with synthetic Admin & Operator.")


if __name__ == "__main__":
    main()

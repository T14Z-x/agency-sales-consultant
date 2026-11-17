import os
from pathlib import Path

import psycopg

from app.config import settings

MIGRATIONS_PATH = Path(__file__).resolve().parent / "migrations"


def run_migrations() -> None:
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured")

    with psycopg.connect(settings.database_url.replace("postgresql+psycopg://", "postgresql://")) as conn:
        conn.autocommit = True
        for migration_path in sorted(MIGRATIONS_PATH.glob("*.sql")):
            sql = migration_path.read_text(encoding="utf-8")
            with conn.cursor() as cursor:
                cursor.execute(sql)

    print(f"Applied {len(list(MIGRATIONS_PATH.glob('*.sql')))} migration(s).")


if __name__ == "__main__":
    run_migrations()

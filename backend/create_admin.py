from __future__ import annotations

import argparse
import getpass
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from sqlalchemy import select

from app.admin_auth import hash_password
from app.database import SessionLocal
from app.models import AdminUser


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Create or update an admin/operator user for the dashboard."
    )
    parser.add_argument("--email", required=True, help="Login email address")
    parser.add_argument("--name", required=True, help="Full display name")
    parser.add_argument(
        "--role",
        choices=("admin", "operator"),
        default="admin",
        help="Account role (default: admin)",
    )
    parser.add_argument(
        "--password",
        default=None,
        help="Password (omit to enter interactively; min 10 characters)",
    )
    args = parser.parse_args()

    email = args.email.strip().lower()
    password = args.password
    if password is None:
        password = getpass.getpass("Password (min 10 characters): ")
        confirm = getpass.getpass("Confirm password: ")
        if password != confirm:
            raise SystemExit("Passwords do not match.")

    if len(password) < 10:
        raise SystemExit("Password must be at least 10 characters long.")

    with SessionLocal() as db:
        existing = db.scalar(select(AdminUser).where(AdminUser.email == email))
        if existing is not None:
            existing.full_name = args.name.strip()
            existing.role = args.role
            existing.password_hash = hash_password(password)
            existing.is_active = True
            db.commit()
            print(f"Updated {args.role} account: {email}")
            return

        user = AdminUser(
            id=uuid.uuid4().hex,
            email=email,
            password_hash=hash_password(password),
            full_name=args.name.strip(),
            role=args.role,
            is_active=True,
            created_at=datetime.now(timezone.utc),
        )
        db.add(user)
        db.commit()
        print(f"Created {args.role} account: {email}")


if __name__ == "__main__":
    main()

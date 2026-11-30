"""PostgreSQL-backed fixed-window rate limiting (M4.2).

Uses atomic INSERT ... ON CONFLICT DO UPDATE counters so concurrent requests
cannot bypass limits, and only trusts X-Forwarded-For when the immediate peer
IP is in settings.trusted_proxy_ips.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import math
import random
import uuid

from fastapi import HTTPException, Request
from sqlalchemy import delete, text
from sqlalchemy.orm import Session

from app.config import settings
from app.database import isolated_session
from app.models import RateLimitCounter, RateLimitEvent


def _trusted_proxies() -> set[str]:
    return {
        ip.strip()
        for ip in settings.trusted_proxy_ips.split(",")
        if ip.strip()
    }


def get_client_ip(request: Request) -> str:
    """Resolve client IP safely without trusting spoofed headers."""
    peer_ip = request.client.host if request.client and request.client.host else "unknown"
    if peer_ip in _trusted_proxies():
        forwarded_for = request.headers.get("x-forwarded-for", "")
        if forwarded_for:
            candidate = forwarded_for.split(",")[0].strip()
            if candidate:
                return candidate
    return peer_ip


def _hash_scope_key(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


def cleanup_expired_rate_limit_counters(db: Session) -> int:
    """Delete expired fixed-window buckets."""
    now = datetime.now(timezone.utc)
    result = db.execute(
        delete(RateLimitCounter).where(RateLimitCounter.window_expires_at < now)
    )
    return int(result.rowcount or 0)


def enforce_rate_limit(
    db: Session,
    *,
    endpoint: str,
    scope_type: str,
    scope_id: str,
    limit: int,
    window_seconds: int,
) -> None:
    """Atomically increment a fixed-window counter and raise 429 with Retry-After if exceeded."""
    if not settings.rate_limit_enabled or limit <= 0 or window_seconds <= 0:
        return

    now_ts = datetime.now(timezone.utc).timestamp()
    window_start = int(now_ts // window_seconds) * window_seconds
    window_end_ts = window_start + window_seconds
    window_expires_at = datetime.fromtimestamp(window_end_ts, tz=timezone.utc)
    retry_after = max(1, int(math.ceil(window_end_ts - now_ts)))

    bucket_key = f"{scope_type}:{_hash_scope_key(scope_id)}:{endpoint}:{window_start}"
    stmt = text(
        """
        INSERT INTO rate_limit_counters (bucket_key, hit_count, window_expires_at)
        VALUES (:bucket_key, 1, :window_expires_at)
        ON CONFLICT (bucket_key) DO UPDATE
        SET hit_count = rate_limit_counters.hit_count + 1,
            window_expires_at = EXCLUDED.window_expires_at
        RETURNING hit_count
        """
    )
    with isolated_session(db) as rl_db:
        hit_count = rl_db.execute(
            stmt,
            {"bucket_key": bucket_key, "window_expires_at": window_expires_at},
        ).scalar_one()

        if int(hit_count) > limit:
            rl_db.add(
                RateLimitEvent(
                    id=uuid.uuid4().hex,
                    endpoint=endpoint,
                    scope_type=scope_type,
                    created_at=datetime.now(timezone.utc),
                )
            )
            rl_db.commit()
            raise HTTPException(
                status_code=429,
                detail=f"Too many requests. Please try again in {retry_after} seconds.",
                headers={"Retry-After": str(retry_after)},
            )

        if random.random() < 0.05:
            cleanup_expired_rate_limit_counters(rl_db)

        rl_db.commit()

"""PostgreSQL-backed fixed-window rate limiting (M4.2).

Uses atomic INSERT ... ON CONFLICT DO UPDATE counters so concurrent requests
cannot bypass limits, and only trusts X-Forwarded-For when the immediate peer
IP matches settings.trusted_proxy_ips (exact IPs or CIDR ranges).

Expected reverse-proxy behaviour:
  - Each trusted reverse proxy appends the connecting peer's IP to
    X-Forwarded-For (or overwrites it at the public edge).
  - get_client_ip() walks X-Forwarded-For right-to-left, skipping hops that
    belong to TRUSTED_PROXY_IPS, and returns the rightmost untrusted IP.
  - This prevents clients from spoofing rate-limit keys by prepending fake
    addresses to X-Forwarded-For.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import ipaddress
import math
import random
import uuid

from fastapi import HTTPException, Request
from sqlalchemy import delete, text
from sqlalchemy.orm import Session

from app.config import settings
from app.database import isolated_session
from app.models import RateLimitCounter, RateLimitEvent


def _parse_trusted_proxies() -> tuple[
    set[str],
    list[ipaddress.IPv4Network | ipaddress.IPv6Network],
]:
    exact_entries: set[str] = set()
    networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for raw in settings.trusted_proxy_ips.split(","):
        entry = raw.strip()
        if not entry:
            continue
        if "/" in entry:
            try:
                networks.append(ipaddress.ip_network(entry, strict=False))
                continue
            except ValueError:
                continue
        try:
            networks.append(ipaddress.ip_network(f"{ipaddress.ip_address(entry)}", strict=False))
            continue
        except ValueError:
            exact_entries.add(entry)
    return exact_entries, networks


def _is_trusted_proxy(
    candidate: str,
    exact_entries: set[str],
    networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network],
) -> bool:
    if candidate in exact_entries:
        return True
    if not networks:
        return False
    try:
        addr = ipaddress.ip_address(candidate)
    except ValueError:
        return False
    return any(addr in net for net in networks)


def get_client_ip(request: Request) -> str:
    """Resolve client IP safely without trusting spoofed forwarded headers."""
    peer_ip = request.client.host if request.client and request.client.host else "unknown"
    exact_entries, networks = _parse_trusted_proxies()
    if not _is_trusted_proxy(peer_ip, exact_entries, networks):
        return peer_ip

    forwarded_for = request.headers.get("x-forwarded-for", "")
    if not forwarded_for:
        return peer_ip

    hops = [part.strip() for part in forwarded_for.split(",") if part.strip()]
    if not hops:
        return peer_ip

    for hop in reversed(hops):
        if not _is_trusted_proxy(hop, exact_entries, networks):
            return hop
    return hops[0]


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

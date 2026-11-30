"""Concurrency-safe AI usage tracking, reservation leases, and spending controls (M4.2).

Uses a serialized database lock (app_settings 'ai_budget_guard' row lock on PostgreSQL,
transaction lock on SQLite) so concurrent requests across visitors cannot race past
daily/monthly spending caps or emergency pause state.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import math
import uuid

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.config import settings
from app.database import isolated_session
from app.models import AIUsageLog, AppSetting

KEY_BUDGET_GUARD = "ai_budget_guard"
KEY_SPENDING_PAUSED = "ai_spending_paused"
KEY_DAILY_CAP = "ai_daily_spend_cap_usd"
KEY_MONTHLY_CAP = "ai_monthly_spend_cap_usd"
KEY_INPUT_COST = "llm_input_cost_per_1m_tokens"
KEY_OUTPUT_COST = "llm_output_cost_per_1m_tokens"


class AIUsageControlError(RuntimeError):
    """Base error when AI spending controls block a provider call."""


class AISpendingPausedError(AIUsageControlError):
    """Raised when emergency AI pause is enabled."""


class AISpendingLimitError(AIUsageControlError):
    """Raised when daily, monthly, or per-session AI limits are reached."""


class AIPricingUnconfiguredError(AIUsageControlError):
    """Raised when spending protection is enabled without valid token pricing."""


class AIMessageBudgetError(AIUsageControlError):
    """Raised when a single visitor message exceeds max provider call attempts."""


@dataclass(frozen=True)
class PricingStatus:
    configured: bool
    input_cost_per_1m: float | None
    output_cost_per_1m: float | None
    reason: str | None = None


@dataclass(frozen=True)
class SpendingSettingsSnapshot:
    paused: bool
    daily_cap_usd: float
    monthly_cap_usd: float
    pricing: PricingStatus


def _parse_optional_float(raw: str | None) -> float | None:
    if raw is None or raw.strip() == "":
        return None
    try:
        val = float(raw)
    except ValueError:
        return None
    if not math.isfinite(val):
        return None
    return val


def _load_settings_map(db: Session) -> dict[str, str]:
    rows = db.scalars(select(AppSetting)).all()
    return {row.key: row.value for row in rows}


def get_spending_settings(db: Session) -> SpendingSettingsSnapshot:
    smap = _load_settings_map(db)
    paused = smap.get(KEY_SPENDING_PAUSED, "false").strip().lower() == "true"

    daily_cap = _parse_optional_float(smap.get(KEY_DAILY_CAP))
    if daily_cap is None or daily_cap < 0:
        daily_cap = settings.ai_daily_spend_cap_usd

    monthly_cap = _parse_optional_float(smap.get(KEY_MONTHLY_CAP))
    if monthly_cap is None or monthly_cap < 0:
        monthly_cap = settings.ai_monthly_spend_cap_usd

    in_cost = _parse_optional_float(smap.get(KEY_INPUT_COST))
    if in_cost is None:
        in_cost = settings.llm_input_cost_per_1m_tokens

    out_cost = _parse_optional_float(smap.get(KEY_OUTPUT_COST))
    if out_cost is None:
        out_cost = settings.llm_output_cost_per_1m_tokens

    if in_cost is None or out_cost is None:
        pricing = PricingStatus(
            configured=False,
            input_cost_per_1m=in_cost,
            output_cost_per_1m=out_cost,
            reason="Token pricing is not configured.",
        )
    elif not math.isfinite(in_cost) or not math.isfinite(out_cost) or in_cost <= 0 or out_cost <= 0:
        pricing = PricingStatus(
            configured=False,
            input_cost_per_1m=in_cost,
            output_cost_per_1m=out_cost,
            reason="Token pricing must be finite positive USD per 1M tokens.",
        )
    else:
        pricing = PricingStatus(
            configured=True,
            input_cost_per_1m=in_cost,
            output_cost_per_1m=out_cost,
        )

    return SpendingSettingsSnapshot(
        paused=paused,
        daily_cap_usd=daily_cap,
        monthly_cap_usd=monthly_cap,
        pricing=pricing,
    )


def compute_cost_usd(
    input_tokens: int,
    output_tokens: int,
    pricing: PricingStatus,
) -> float | None:
    if not pricing.configured or pricing.input_cost_per_1m is None or pricing.output_cost_per_1m is None:
        return None
    cost = (
        (max(0, input_tokens) * pricing.input_cost_per_1m)
        + (max(0, output_tokens) * pricing.output_cost_per_1m)
    ) / 1_000_000.0
    return round(cost, 6)


def _acquire_budget_guard_lock(db: Session) -> None:
    """Serialize budget check + reservation across concurrent DB transactions."""
    from sqlalchemy import text

    db.execute(
        text(
            "INSERT INTO app_settings (key, value) VALUES (:k, :v) "
            "ON CONFLICT (key) DO NOTHING"
        ),
        {"k": KEY_BUDGET_GUARD, "v": "active"},
    )
    db.execute(
        select(AppSetting)
        .where(AppSetting.key == KEY_BUDGET_GUARD)
        .with_for_update()
    ).scalar_one()


def _reconcile_expired_reservations(db: Session, now: datetime) -> int:
    """Release genuinely expired pending leases inside the serialized budget lock."""
    result = db.execute(
        update(AIUsageLog)
        .where(
            AIUsageLog.status == "pending",
            AIUsageLog.lease_expires_at <= now,
        )
        .values(
            status="failed",
            error_code="lease_expired",
            reserved_cost_usd=Decimal("0"),
            completed_at=now,
        )
        .execution_options(synchronize_session=False)
    )
    return int(result.rowcount or 0)


def _sum_spend_since(db: Session, since: datetime) -> float:
    completed_sum = db.scalar(
        select(func.coalesce(func.sum(AIUsageLog.estimated_cost_usd), 0)).where(
            AIUsageLog.status == "completed",
            AIUsageLog.created_at >= since,
        )
    )
    pending_sum = db.scalar(
        select(func.coalesce(func.sum(AIUsageLog.reserved_cost_usd), 0)).where(
            AIUsageLog.status == "pending",
            AIUsageLog.created_at >= since,
        )
    )
    return float(completed_sum or 0) + float(pending_sum or 0)


def verify_ai_available(
    db: Session,
    *,
    visitor_session_id: str | None = None,
) -> SpendingSettingsSnapshot:
    """Fail-closed pre-flight check for pause state, valid pricing, and caps.

    Runs in an isolated short-lived transaction and always commits (on success)
    or rolls back (on error) before returning so ``ai_budget_guard`` is never
    left locked across downstream calls.
    """
    now = datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)

    with isolated_session(db) as usage_db:
        _acquire_budget_guard_lock(usage_db)
        snapshot = get_spending_settings(usage_db)

        if snapshot.paused:
            usage_db.rollback()
            raise AISpendingPausedError("AI consultant is temporarily paused.")

        if settings.ai_spending_protection_enabled and not snapshot.pricing.configured:
            usage_db.rollback()
            raise AIPricingUnconfiguredError(
                snapshot.pricing.reason or "AI token pricing is not configured."
            )

        _reconcile_expired_reservations(usage_db, now)

        if visitor_session_id is not None and settings.ai_max_calls_per_session_per_day > 0:
            session_calls = int(
                usage_db.scalar(
                    select(func.count(AIUsageLog.id)).where(
                        AIUsageLog.visitor_session_id == visitor_session_id,
                        AIUsageLog.created_at >= day_start,
                        AIUsageLog.status.in_(("pending", "completed")),
                    )
                )
                or 0
            )
            if session_calls >= settings.ai_max_calls_per_session_per_day:
                usage_db.rollback()
                raise AISpendingLimitError("Daily session AI limit reached.")

        if settings.ai_spending_protection_enabled:
            daily_spend = _sum_spend_since(usage_db, day_start)
            monthly_spend = _sum_spend_since(usage_db, month_start)
            if daily_spend >= snapshot.daily_cap_usd:
                usage_db.rollback()
                raise AISpendingLimitError("Daily AI spending cap reached.")
            if monthly_spend >= snapshot.monthly_cap_usd:
                usage_db.rollback()
                raise AISpendingLimitError("Monthly AI spending cap reached.")

        usage_db.commit()
        return snapshot


def reserve_ai_budget(
    db: Session,
    *,
    conversation_id: str | None,
    visitor_session_id: str | None,
    operation: str,
    estimated_input_tokens: int,
    max_output_tokens: int,
) -> tuple[str, PricingStatus]:
    """Check pause/pricing/caps and insert a pending reservation row atomically."""
    now = datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    month_start = day_start.replace(day=1)

    with isolated_session(db) as usage_db:
        _acquire_budget_guard_lock(usage_db)
        snapshot = get_spending_settings(usage_db)

        if snapshot.paused:
            usage_db.rollback()
            raise AISpendingPausedError("AI consultant is temporarily paused.")

        if settings.ai_spending_protection_enabled and not snapshot.pricing.configured:
            usage_db.rollback()
            raise AIPricingUnconfiguredError(
                snapshot.pricing.reason or "AI token pricing is not configured."
            )

        _reconcile_expired_reservations(usage_db, now)

        if visitor_session_id is not None and settings.ai_max_calls_per_session_per_day > 0:
            session_calls = int(
                usage_db.scalar(
                    select(func.count(AIUsageLog.id)).where(
                        AIUsageLog.visitor_session_id == visitor_session_id,
                        AIUsageLog.created_at >= day_start,
                        AIUsageLog.status.in_(("pending", "completed")),
                    )
                )
                or 0
            )
            if session_calls >= settings.ai_max_calls_per_session_per_day:
                usage_db.rollback()
                raise AISpendingLimitError("Daily session AI limit reached.")

        reserved_cost = (
            compute_cost_usd(estimated_input_tokens, max_output_tokens, snapshot.pricing)
            or 0.0
        )

        if settings.ai_spending_protection_enabled:
            daily_spend = _sum_spend_since(usage_db, day_start)
            monthly_spend = _sum_spend_since(usage_db, month_start)
            if daily_spend + reserved_cost > snapshot.daily_cap_usd:
                usage_db.rollback()
                raise AISpendingLimitError("Daily AI spending cap reached.")
            if monthly_spend + reserved_cost > snapshot.monthly_cap_usd:
                usage_db.rollback()
                raise AISpendingLimitError("Monthly AI spending cap reached.")

        lease_seconds = max(settings.ai_reservation_lease_seconds, settings.llm_timeout_seconds + 30)
        usage_id = uuid.uuid4().hex
        usage_db.add(
            AIUsageLog(
                id=usage_id,
                conversation_id=conversation_id,
                visitor_session_id=visitor_session_id,
                operation=operation,
                provider=settings.llm_provider,
                model=settings.llm_model,
                status="pending",
                reserved_cost_usd=Decimal(f"{reserved_cost:.6f}"),
                lease_expires_at=now + timedelta(seconds=lease_seconds),
                created_at=now,
            )
        )
        usage_db.commit()
        return usage_id, snapshot.pricing


def complete_ai_usage(
    db: Session,
    usage_id: str,
    *,
    pricing: PricingStatus,
    input_tokens: int | None,
    output_tokens: int | None,
    total_tokens: int | None,
    latency_ms: int,
) -> None:
    now = datetime.now(timezone.utc)
    estimated_cost: Decimal | None = None
    error_code: str | None = None

    with isolated_session(db) as usage_db:
        if input_tokens is not None or output_tokens is not None:
            in_tok = input_tokens or 0
            out_tok = output_tokens or 0
            if total_tokens is not None and total_tokens > (in_tok + out_tok):
                out_tok = max(out_tok, total_tokens - in_tok)
            computed = compute_cost_usd(in_tok, out_tok, pricing)
            if computed is not None:
                estimated_cost = Decimal(f"{computed:.6f}")
        else:
            # Provider omitted usage metadata: retain conservative reserved cost
            # and flag for admin review instead of treating the call as $0.00.
            existing = usage_db.get(AIUsageLog, usage_id)
            if existing is not None:
                estimated_cost = existing.reserved_cost_usd
            error_code = "usage_metadata_missing"

        usage_db.execute(
            update(AIUsageLog)
            .where(AIUsageLog.id == usage_id)
            .values(
                status="completed",
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                estimated_cost_usd=estimated_cost,
                reserved_cost_usd=Decimal("0"),
                error_code=error_code,
                latency_ms=latency_ms,
                completed_at=now,
            )
            .execution_options(synchronize_session=False)
        )
        usage_db.commit()


def fail_ai_usage(
    db: Session,
    usage_id: str,
    *,
    error_code: str,
    latency_ms: int,
) -> None:
    now = datetime.now(timezone.utc)
    with isolated_session(db) as usage_db:
        usage_db.execute(
            update(AIUsageLog)
            .where(AIUsageLog.id == usage_id)
            .values(
                status="failed",
                error_code=error_code[:64],
                reserved_cost_usd=Decimal("0"),
                latency_ms=latency_ms,
                completed_at=now,
            )
            .execution_options(synchronize_session=False)
        )
        usage_db.commit()

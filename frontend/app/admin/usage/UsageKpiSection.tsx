'use client';

import { Badge, BadgeTone } from '../../../components/ui';
import { AIUsageSummaryResponse } from '../lib';

type UsageKpiSectionProps = {
  summary: AIUsageSummaryResponse;
};

function limitBadgeTone(
  warningReached: boolean,
  limitReached: boolean,
): BadgeTone {
  if (limitReached) return 'danger';
  if (warningReached) return 'warning';
  return 'neutral';
}

function progressToneClass(
  warningReached: boolean,
  limitReached: boolean,
): string {
  if (limitReached) return 'danger';
  if (warningReached) return 'warning';
  return '';
}

export function UsageKpiSection({ summary }: UsageKpiSectionProps) {
  const { today, month, limits, settings } = summary;
  const { daily, monthly, per_conversation: conv } = limits;

  const dailyFillClass = progressToneClass(
    daily.warning_reached,
    daily.limit_reached,
  );
  const monthlyFillClass = progressToneClass(
    monthly.warning_reached,
    monthly.limit_reached,
  );
  const convFillClass = progressToneClass(
    conv.warning_reached,
    conv.limit_reached,
  );

  return (
    <section aria-label="Usage metrics" className="admin-kpi-grid">
      <div className="admin-card admin-kpi-card">
        <div className="admin-kpi-top">
          <span>Today&apos;s Spend</span>
          <Badge
            tone={limitBadgeTone(daily.warning_reached, daily.limit_reached)}
          >
            {daily.used_pct}% of cap
          </Badge>
        </div>
        <div className="admin-kpi-value">${daily.used_usd.toFixed(4)}</div>
        <div className="admin-progress">
          <div
            aria-label={`Daily spend ${daily.used_pct}% of $${daily.cap_usd.toFixed(2)} cap`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(daily.used_pct)}
            className="admin-progress-bar admin-progress-bar-marked"
            role="progressbar"
            style={{ flex: 1 }}
          >
            <i
              className={dailyFillClass}
              style={{ width: `${Math.min(100, Math.max(0, daily.used_pct))}%` }}
            />
            {settings.spending_protection_enabled && (
              <span
                className="admin-progress-threshold"
                style={{ left: `${daily.warning_threshold_pct}%` }}
                title={`Warning threshold: ${daily.warning_threshold_pct}%`}
              />
            )}
          </div>
        </div>
        <div className="admin-kpi-sub">
          Cap <strong>${daily.cap_usd.toFixed(2)}</strong> · Completed $
          {today.estimated_cost_usd.toFixed(4)} · Pending $
          {today.reserved_cost_usd.toFixed(4)}
        </div>
      </div>

      <div className="admin-card admin-kpi-card">
        <div className="admin-kpi-top">
          <span>Month Spend</span>
          <Badge
            tone={limitBadgeTone(
              monthly.warning_reached,
              monthly.limit_reached,
            )}
          >
            {monthly.used_pct}% of cap
          </Badge>
        </div>
        <div className="admin-kpi-value">${monthly.used_usd.toFixed(4)}</div>
        <div className="admin-progress">
          <div
            aria-label={`Monthly spend ${monthly.used_pct}% of $${monthly.cap_usd.toFixed(2)} cap`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(monthly.used_pct)}
            className="admin-progress-bar admin-progress-bar-marked"
            role="progressbar"
            style={{ flex: 1 }}
          >
            <i
              className={monthlyFillClass}
              style={{
                width: `${Math.min(100, Math.max(0, monthly.used_pct))}%`,
              }}
            />
            {settings.spending_protection_enabled && (
              <span
                className="admin-progress-threshold"
                style={{ left: `${monthly.warning_threshold_pct}%` }}
                title={`Warning threshold: ${monthly.warning_threshold_pct}%`}
              />
            )}
          </div>
        </div>
        <div className="admin-kpi-sub">
          Monthly Cap <strong>${monthly.cap_usd.toFixed(2)}</strong> · Pending $
          {month.reserved_cost_usd.toFixed(4)}
        </div>
      </div>

      <div className="admin-card admin-kpi-card">
        <div className="admin-kpi-top">
          <span>Per-Conversation Cap</span>
          {conv.cap_usd === null ? (
            <Badge tone="neutral">Unlimited</Badge>
          ) : (
            <Badge
              tone={limitBadgeTone(conv.warning_reached, conv.limit_reached)}
            >
              {conv.limit_reached
                ? `${conv.conversations_at_limit} at limit`
                : conv.warning_reached
                  ? `${conv.conversations_at_warning} at warning`
                  : `${conv.max_used_pct}% peak`}
            </Badge>
          )}
        </div>
        <div className="admin-kpi-value">
          {conv.cap_usd === null ? 'Unlimited' : `$${conv.cap_usd.toFixed(2)}`}
        </div>
        {conv.cap_usd !== null && (
          <div className="admin-progress">
            <div
              aria-label={`Highest active conversation lifetime spend ${conv.max_used_pct}% of $${conv.cap_usd.toFixed(2)} cap`}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={Math.round(conv.max_used_pct)}
              className="admin-progress-bar admin-progress-bar-marked"
              role="progressbar"
              style={{ flex: 1 }}
            >
              <i
                className={convFillClass}
                style={{
                  width: `${Math.min(100, Math.max(0, conv.max_used_pct))}%`,
                }}
              />
              {settings.spending_protection_enabled && (
                <span
                  className="admin-progress-threshold"
                  style={{ left: `${conv.warning_threshold_pct}%` }}
                  title={`Warning threshold: ${conv.warning_threshold_pct}%`}
                />
              )}
            </div>
          </div>
        )}
        <div className="admin-kpi-sub">
          Peak lifetime{' '}
          <strong>${conv.max_conversation_spend_usd.toFixed(4)}</strong>
          {conv.cap_usd !== null && (
            <>
              {' '}
              · {conv.conversations_at_warning} warning ·{' '}
              {conv.conversations_at_limit} at limit
            </>
          )}
        </div>
      </div>

      <div className="admin-card admin-kpi-card">
        <div className="admin-kpi-top">
          <span>Today&apos;s Requests</span>
          <Badge tone="neutral">24h</Badge>
        </div>
        <div className="admin-kpi-value">{today.requests.toLocaleString()}</div>
        <div className="admin-kpi-sub">
          <strong>{today.completed}</strong> ok · {today.failed} failed ·{' '}
          {today.rate_limit_rejections} rate-limited
        </div>
      </div>

      <div className="admin-card admin-kpi-card">
        <div className="admin-kpi-top">
          <span>Month Tokens</span>
          <Badge tone="neutral">MTD</Badge>
        </div>
        <div className="admin-kpi-value">
          {month.total_tokens.toLocaleString()}
        </div>
        <div className="admin-kpi-sub">
          In <strong>{month.input_tokens.toLocaleString()}</strong> · Out{' '}
          <strong>{month.output_tokens.toLocaleString()}</strong>
        </div>
      </div>
    </section>
  );
}

'use client';

import { FormEvent, useEffect, useState } from 'react';

import {
  AlertBanner,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AIUsageSummaryResponse,
  AdminApiError,
  AdminUser,
  adminFetch,
} from '../lib';

function pctOfCap(used: number, cap: number): number {
  if (cap <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / cap) * 100)));
}

export default function AdminUsagePage() {
  const [summary, setSummary] = useState<AIUsageSummaryResponse | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [dailyCap, setDailyCap] = useState('');
  const [monthlyCap, setMonthlyCap] = useState('');
  const [inputCost, setInputCost] = useState('');
  const [outputCost, setOutputCost] = useState('');

  const [pendingPauseNext, setPendingPauseNext] = useState<boolean | null>(null);
  const [pendingZeroCapPayload, setPendingZeroCapPayload] = useState<Record<
    string,
    number
  > | null>(null);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [usageData, userData] = await Promise.all([
        adminFetch<AIUsageSummaryResponse>('/api/admin/ai-usage/summary'),
        adminFetch<AdminUser>('/api/admin/auth/me'),
      ]);
      setSummary(usageData);
      setMe(userData);
      setDailyCap(String(usageData.settings.daily_cap_usd));
      setMonthlyCap(String(usageData.settings.monthly_cap_usd));
      setInputCost(
        usageData.settings.input_cost_per_1m_tokens != null
          ? String(usageData.settings.input_cost_per_1m_tokens)
          : '',
      );
      setOutputCost(
        usageData.settings.output_cost_per_1m_tokens != null
          ? String(usageData.settings.output_cost_per_1m_tokens)
          : '',
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Failed to load AI usage.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const isAdmin = me?.role === 'admin';

  async function executeTogglePause(nextPaused: boolean) {
    if (!summary || !isAdmin || saving) return;
    setPendingPauseNext(null);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify({ paused: nextPaused }),
      });
      setNotice(
        nextPaused
          ? 'Emergency AI pause enabled. New provider calls are blocked.'
          : 'Emergency AI pause disabled.',
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update pause state.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function submitSettingsPayload(payload: Record<string, number>) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setNotice('Spending limits and token pricing saved.');
      await loadAll();
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Could not save settings.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin || saving) return;
    setError(null);
    setNotice(null);

    const payload: Record<string, number> = {};
    if (dailyCap.trim() !== '') {
      const value = Number(dailyCap);
      if (!Number.isFinite(value) || value < 0) {
        setError('Daily spend cap must be a finite non-negative number.');
        return;
      }
      payload.daily_cap_usd = value;
    }
    if (monthlyCap.trim() !== '') {
      const value = Number(monthlyCap);
      if (!Number.isFinite(value) || value < 0) {
        setError('Monthly spend cap must be a finite non-negative number.');
        return;
      }
      payload.monthly_cap_usd = value;
    }
    if (inputCost.trim() !== '') {
      const value = Number(inputCost);
      if (!Number.isFinite(value) || value <= 0) {
        setError('Input token cost must be a finite number greater than zero.');
        return;
      }
      payload.input_cost_per_1m_tokens = value;
    }
    if (outputCost.trim() !== '') {
      const value = Number(outputCost);
      if (!Number.isFinite(value) || value <= 0) {
        setError(
          'Output token cost must be a finite number greater than zero.',
        );
        return;
      }
      payload.output_cost_per_1m_tokens = value;
    }

    if (Object.keys(payload).length === 0) {
      setError(
        'Enter at least one spending cap or token pricing value before saving.',
      );
      return;
    }

    if (payload.daily_cap_usd === 0 || payload.monthly_cap_usd === 0) {
      setPendingZeroCapPayload(payload);
      return;
    }

    await submitSettingsPayload(payload);
  }

  const dailyUsedPct = summary
    ? pctOfCap(
        summary.today.estimated_cost_usd + summary.today.reserved_cost_usd,
        summary.settings.daily_cap_usd,
      )
    : 0;
  const monthlyUsedPct = summary
    ? pctOfCap(
        summary.month.estimated_cost_usd,
        summary.settings.monthly_cap_usd,
      )
    : 0;

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          <div className="admin-actions-row">
            {summary && (
              <Badge dot tone={summary.settings.paused ? 'danger' : 'success'}>
                {summary.settings.paused ? 'AI Paused' : 'AI Active'}
              </Badge>
            )}
            <Button
              disabled={loading || saving}
              onClick={() => void loadAll()}
              variant="secondary"
            >
              Refresh
            </Button>
            {isAdmin && summary && (
              <Button
                disabled={saving}
                onClick={() => setPendingPauseNext(!summary.settings.paused)}
                variant={summary.settings.paused ? 'primary' : 'danger'}
              >
                {summary.settings.paused
                  ? 'Resume AI Responses'
                  : 'Emergency Pause AI'}
              </Button>
            )}
          </div>
        }
        description="Monitor provider requests, tokens, estimated spend, rate-limit events, and emergency pause controls."
        title="AI Usage & Spending Controls"
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      {loading ? (
        <div className="admin-card">
          <p className="admin-empty" role="status">
            Loading AI usage summary…
          </p>
        </div>
      ) : !summary ? (
        <EmptyState
          description="Verify backend connectivity or try refreshing the usage summary."
          title="AI usage summary is unavailable."
        />
      ) : (
        <>
          {isAdmin && summary.settings.spending_protection_enabled === false && (
            <AlertBanner
              role="status"
              title="Spending protection is disabled:"
              tone="warning"
            >
              AI spending caps are not enforced while{' '}
              <code>AI_SPENDING_PROTECTION_ENABLED</code> is disabled in backend
              configuration.
            </AlertBanner>
          )}
          {!summary.settings.pricing_configured && (
            <AlertBanner title="Token pricing not configured:" tone="error">
              {summary.settings.pricing_reason ??
                'Configure input and output token pricing below.'}{' '}
              Spending protection fails closed until valid pricing is set.
            </AlertBanner>
          )}
          {summary.settings.paused && (
            <AlertBanner title="Emergency AI Pause is ACTIVE:" tone="error">
              All new provider calls are blocked while existing conversations
              and handoffs remain available.
            </AlertBanner>
          )}
          {summary.month.unknown_usage_calls > 0 && (
            <AlertBanner role="status" title="Review needed:" tone="warning">
              {summary.month.unknown_usage_calls} completed provider call(s)
              this month returned without token usage metadata. Conservative
              reserved costs were retained in spend totals.
            </AlertBanner>
          )}

          <section aria-label="Usage metrics" className="admin-kpi-grid">
            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Today&apos;s Spend</span>
                <Badge tone={dailyUsedPct >= 85 ? 'warning' : 'neutral'}>
                  {dailyUsedPct}% of cap
                </Badge>
              </div>
              <div className="admin-kpi-value">
                ${summary.today.estimated_cost_usd.toFixed(4)}
              </div>
              <div className="admin-progress">
                <div className="admin-progress-bar" style={{ flex: 1 }}>
                  <i style={{ width: `${dailyUsedPct}%` }} />
                </div>
              </div>
              <div className="admin-kpi-sub">
                Cap <strong>${summary.settings.daily_cap_usd.toFixed(2)}</strong>{' '}
                · Pending ${summary.today.reserved_cost_usd.toFixed(4)}
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Month Spend</span>
                <Badge tone={monthlyUsedPct >= 85 ? 'warning' : 'neutral'}>
                  {monthlyUsedPct}% of cap
                </Badge>
              </div>
              <div className="admin-kpi-value">
                ${summary.month.estimated_cost_usd.toFixed(4)}
              </div>
              <div className="admin-progress">
                <div className="admin-progress-bar" style={{ flex: 1 }}>
                  <i style={{ width: `${monthlyUsedPct}%` }} />
                </div>
              </div>
              <div className="admin-kpi-sub">
                Monthly Cap{' '}
                <strong>${summary.settings.monthly_cap_usd.toFixed(2)}</strong>
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Today&apos;s Requests</span>
                <Badge tone="neutral">24h</Badge>
              </div>
              <div className="admin-kpi-value">{summary.today.requests}</div>
              <div className="admin-kpi-sub">
                <strong>{summary.today.completed}</strong> ok ·{' '}
                {summary.today.failed} failed ·{' '}
                {summary.today.rate_limit_rejections} rate-limited
              </div>
            </div>

            <div className="admin-card admin-kpi-card">
              <div className="admin-kpi-top">
                <span>Month Tokens</span>
                <Badge tone="neutral">MTD</Badge>
              </div>
              <div className="admin-kpi-value">
                {summary.month.total_tokens.toLocaleString()}
              </div>
              <div className="admin-kpi-sub">
                In <strong>{summary.month.input_tokens.toLocaleString()}</strong>{' '}
                · Out{' '}
                <strong>{summary.month.output_tokens.toLocaleString()}</strong>
              </div>
            </div>
          </section>

          <section className="admin-table-wrap">
            <div className="admin-table-head">
              <h2>Provider &amp; Operation Breakdown (This Month)</h2>
              <Badge tone="neutral">{summary.month.requests} total calls</Badge>
            </div>
            {summary.breakdown.length === 0 ? (
              <div className="admin-table-empty">
                <EmptyState
                  description="Provider request telemetry will appear here once visitors interact with the AI consultant."
                  title="No provider calls recorded this month."
                />
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Model</th>
                      <th>Operation</th>
                      <th className="admin-num">Requests</th>
                      <th className="admin-num">Failed</th>
                      <th className="admin-num">Tokens</th>
                      <th className="admin-num">Est. Spend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.breakdown.map((row) => (
                      <tr key={`${row.provider}-${row.model}-${row.operation}`}>
                        <td>
                          <Badge tone="neutral">{row.provider}</Badge>
                        </td>
                        <td>
                          <code className="admin-mono">{row.model}</code>
                        </td>
                        <td>
                          <Badge tone="info">{row.operation}</Badge>
                        </td>
                        <td className="admin-num">
                          {row.requests.toLocaleString()}
                        </td>
                        <td className="admin-num">
                          {row.failed > 0 ? (
                            <Badge tone="danger">{row.failed}</Badge>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="admin-num">
                          {row.total_tokens.toLocaleString()}
                        </td>
                        <td className="admin-num">
                          <strong>${row.estimated_cost_usd.toFixed(5)}</strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="admin-card">
            <div className="admin-card-head">
              <div>
                <h2>Spending Thresholds &amp; Provider Token Pricing</h2>
                <p className="admin-card-sub">
                  Verify token pricing against your active Google Gemini billing
                  tier. Values are in USD per 1,000,000 tokens.
                </p>
              </div>
              <Badge
                dot
                tone={
                  summary.settings.pricing_configured ? 'success' : 'danger'
                }
              >
                {summary.settings.pricing_configured
                  ? 'Pricing Configured'
                  : 'Pricing Required'}
              </Badge>
            </div>

            <form
              className="admin-form-grid"
              noValidate
              onSubmit={(e) => void saveSettings(e)}
            >
              <div className="admin-field">
                <label htmlFor="daily-cap-input">Daily Spend Cap (USD)</label>
                <input
                  className="admin-input"
                  disabled={!isAdmin || saving}
                  id="daily-cap-input"
                  min="0"
                  onChange={(e) => setDailyCap(e.target.value)}
                  step="0.01"
                  type="number"
                  value={dailyCap}
                />
                <span className="admin-field-hint">
                  Blocks new AI calls once daily spend + active reservations
                  reach this cap.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="monthly-cap-input">
                  Monthly Spend Cap (USD)
                </label>
                <input
                  className="admin-input"
                  disabled={!isAdmin || saving}
                  id="monthly-cap-input"
                  min="0"
                  onChange={(e) => setMonthlyCap(e.target.value)}
                  step="0.01"
                  type="number"
                  value={monthlyCap}
                />
                <span className="admin-field-hint">
                  Calendar-month ceiling across all visitor sessions and
                  operations.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="input-cost-input">
                  Input Cost / 1M Tokens (USD)
                </label>
                <input
                  className="admin-input"
                  disabled={!isAdmin || saving}
                  id="input-cost-input"
                  min="0.0001"
                  onChange={(e) => setInputCost(e.target.value)}
                  placeholder="e.g. 0.10"
                  step="0.0001"
                  type="number"
                  value={inputCost}
                />
                <span className="admin-field-hint">
                  Applied to prompt + context input tokens reported by the
                  provider.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="output-cost-input">
                  Output Cost / 1M Tokens (USD)
                </label>
                <input
                  className="admin-input"
                  disabled={!isAdmin || saving}
                  id="output-cost-input"
                  min="0.0001"
                  onChange={(e) => setOutputCost(e.target.value)}
                  placeholder="e.g. 0.40"
                  step="0.0001"
                  type="number"
                  value={outputCost}
                />
                <span className="admin-field-hint">
                  Applied to generated response tokens and worst-case pre-call
                  reservations.
                </span>
              </div>

              <div className="admin-form-actions">
                <span className="admin-muted">
                  {isAdmin
                    ? 'Changes apply immediately to new provider requests and are recorded in the audit log.'
                    : 'Read-only view. Only administrators can modify spending caps or token pricing.'}
                </span>
                {isAdmin && (
                  <Button
                    disabled={saving}
                    loading={saving}
                    type="submit"
                    variant="primary"
                  >
                    {saving ? 'Saving…' : 'Save Thresholds & Pricing'}
                  </Button>
                )}
              </div>
            </form>
          </section>
        </>
      )}

      <ConfirmDialog
        busy={saving}
        cancelLabel="Cancel"
        confirmLabel={
          pendingPauseNext ? 'Enable Emergency Pause' : 'Resume AI Responses'
        }
        consequence={
          pendingPauseNext
            ? 'All new visitor AI provider calls will be blocked immediately while existing conversations and handoffs remain accessible.'
            : 'New visitor requests will immediately resume calling the configured AI provider.'
        }
        description={
          pendingPauseNext
            ? 'Enable Emergency AI Pause?'
            : 'Resume live AI responses?'
        }
        onCancel={() => setPendingPauseNext(null)}
        onConfirm={() => {
          if (pendingPauseNext !== null) {
            void executeTogglePause(pendingPauseNext);
          }
        }}
        open={pendingPauseNext !== null}
        title={
          pendingPauseNext ? 'Emergency Pause AI' : 'Resume AI Responses'
        }
        tone={pendingPauseNext ? 'danger' : 'primary'}
      />

      <ConfirmDialog
        busy={saving}
        cancelLabel="Cancel"
        confirmLabel="Save $0.00 cap"
        consequence="A $0.00 spending cap immediately blocks all new AI provider calls until the cap is raised."
        description="You are saving a $0.00 spending cap. Continue?"
        onCancel={() => setPendingZeroCapPayload(null)}
        onConfirm={() => {
          if (pendingZeroCapPayload) {
            const payload = pendingZeroCapPayload;
            setPendingZeroCapPayload(null);
            void submitSettingsPayload(payload);
          }
        }}
        open={pendingZeroCapPayload !== null}
        title="Confirm zero spending cap"
        tone="danger"
      />
    </div>
  );
}

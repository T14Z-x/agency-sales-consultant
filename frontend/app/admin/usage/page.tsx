'use client';

import { FormEvent, useEffect, useState } from 'react';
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
      setError(err instanceof AdminApiError ? err.message : 'Failed to load AI usage.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function togglePause() {
    if (!summary || !isAdmin || saving) return;
    const nextPaused = !summary.settings.paused;
    const confirmMessage = nextPaused
      ? 'Enable Emergency AI Pause? All new visitor AI provider calls will be blocked immediately.'
      : 'Resume AI responses? New visitor requests will resume calling the AI provider.';
    if (!window.confirm(confirmMessage)) {
      return;
    }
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
      setError(err instanceof AdminApiError ? err.message : 'Could not update pause state.');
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
        setError('Output token cost must be a finite number greater than zero.');
        return;
      }
      payload.output_cost_per_1m_tokens = value;
    }

    if (Object.keys(payload).length === 0) {
      setError('Enter at least one spending cap or token pricing value before saving.');
      return;
    }

    if (
      (payload.daily_cap_usd === 0 || payload.monthly_cap_usd === 0) &&
      !window.confirm(
        'You are saving a $0.00 spending cap, which will block new AI calls. Continue?',
      )
    ) {
      return;
    }

    setSaving(true);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setNotice('Spending limits and token pricing saved.');
      await loadAll();
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  const isAdmin = me?.role === 'admin';
  const dailyUsedPct = summary
    ? pctOfCap(
        summary.today.estimated_cost_usd + summary.today.reserved_cost_usd,
        summary.settings.daily_cap_usd,
      )
    : 0;
  const monthlyUsedPct = summary
    ? pctOfCap(summary.month.estimated_cost_usd, summary.settings.monthly_cap_usd)
    : 0;

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>AI Usage &amp; Spending Controls</h1>
          <p>
            Monitor provider requests, tokens, estimated spend, rate-limit events, and emergency pause controls.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {summary && (
            <span className={`admin-badge ${summary.settings.paused ? 'danger' : 'success'}`}>
              {summary.settings.paused ? 'AI Paused' : 'AI Active'}
            </span>
          )}
          <button
            className="admin-btn"
            disabled={loading || saving}
            onClick={() => void loadAll()}
            type="button"
          >
            Refresh
          </button>
          {isAdmin && summary && (
            <button
              className={`admin-btn ${summary.settings.paused ? 'primary' : 'danger'}`}
              disabled={saving}
              onClick={() => void togglePause()}
              type="button"
            >
              {summary.settings.paused ? 'Resume AI Responses' : 'Emergency Pause AI'}
            </button>
          )}
        </div>
      </header>

      {error && (
        <div className="admin-banner error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <div className="admin-card">
          <p className="admin-empty">Loading AI usage summary…</p>
        </div>
      ) : !summary ? (
        <div className="admin-card">
          <p className="admin-empty">AI usage summary is unavailable.</p>
        </div>
      ) : (
        <>
          {isAdmin && summary.settings.spending_protection_enabled === false && (
            <div className="admin-banner warning" role="status">
              <div>
                <strong>Spending protection is disabled:</strong>{' '}
                AI spending caps are not enforced while{' '}
                <code>AI_SPENDING_PROTECTION_ENABLED</code> is disabled in backend
                configuration.
              </div>
            </div>
          )}
          {!summary.settings.pricing_configured && (
            <div className="admin-banner error" role="alert">
              <div>
                <strong>Token pricing not configured:</strong>{' '}
                {summary.settings.pricing_reason ?? 'Configure input and output token pricing below.'}{' '}
                Spending protection fails closed until valid pricing is set.
              </div>
            </div>
          )}

          {summary.settings.paused && (
            <div className="admin-banner error" role="alert">
              <div>
                <strong>Emergency AI Pause is ACTIVE:</strong> All new provider calls are blocked while existing conversations and handoffs remain available.
              </div>
            </div>
          )}

          {summary.month.unknown_usage_calls > 0 && (
            <div className="admin-banner warning">
              <div>
                <strong>Review needed:</strong> {summary.month.unknown_usage_calls} completed provider call(s) this month returned without token usage metadata. Conservative reserved costs were retained in spend totals.
              </div>
            </div>
          )}

          <section className="admin-kpi-grid">
            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Today&apos;s Spend</span>
                <span className="admin-pill-tag">{dailyUsedPct}% of cap</span>
              </div>
              <div className="admin-kpi-value">
                ${summary.today.estimated_cost_usd.toFixed(4)}
              </div>
              <div className="admin-progress" style={{ marginBottom: 8 }}>
                <div className="admin-progress-bar" style={{ flex: 1 }}>
                  <i style={{ width: `${dailyUsedPct}%` }} />
                </div>
              </div>
              <div className="admin-kpi-sub">
                Cap <strong>${summary.settings.daily_cap_usd.toFixed(2)}</strong> · Pending ${summary.today.reserved_cost_usd.toFixed(4)}
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Month Spend</span>
                <span className="admin-pill-tag">{monthlyUsedPct}% of cap</span>
              </div>
              <div className="admin-kpi-value">
                ${summary.month.estimated_cost_usd.toFixed(4)}
              </div>
              <div className="admin-progress" style={{ marginBottom: 8 }}>
                <div className="admin-progress-bar" style={{ flex: 1 }}>
                  <i style={{ width: `${monthlyUsedPct}%` }} />
                </div>
              </div>
              <div className="admin-kpi-sub">
                Monthly Cap <strong>${summary.settings.monthly_cap_usd.toFixed(2)}</strong>
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Today&apos;s Requests</span>
                <span className="admin-pill-tag">24h</span>
              </div>
              <div className="admin-kpi-value">{summary.today.requests}</div>
              <div className="admin-kpi-sub">
                <strong>{summary.today.completed}</strong> ok · {summary.today.failed} failed · {summary.today.rate_limit_rejections} rate-limited
              </div>
            </div>

            <div className="admin-card">
              <div className="admin-kpi-top">
                <span>Month Tokens</span>
                <span className="admin-pill-tag">MTD</span>
              </div>
              <div className="admin-kpi-value">
                {summary.month.total_tokens.toLocaleString()}
              </div>
              <div className="admin-kpi-sub">
                In <strong>{summary.month.input_tokens.toLocaleString()}</strong> · Out <strong>{summary.month.output_tokens.toLocaleString()}</strong>
              </div>
            </div>
          </section>

          <section className="admin-card">
            <div className="admin-card-head">
              <h2>Provider &amp; Operation Breakdown (This Month)</h2>
              <span className="admin-pill-tag">
                {summary.month.requests} total calls
              </span>
            </div>
            {summary.breakdown.length === 0 ? (
              <p className="admin-empty">No provider calls recorded this month.</p>
            ) : (
              <div className="admin-table-wrap">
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
                          <span className="admin-badge">{row.provider}</span>
                        </td>
                        <td>
                          <code className="admin-mono">{row.model}</code>
                        </td>
                        <td>
                          <span className="admin-badge accent">{row.operation}</span>
                        </td>
                        <td className="admin-num">{row.requests.toLocaleString()}</td>
                        <td className="admin-num">
                          {row.failed > 0 ? (
                            <span className="admin-badge danger">{row.failed}</span>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="admin-num">{row.total_tokens.toLocaleString()}</td>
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
                <p className="admin-muted" style={{ marginTop: 4 }}>
                  Verify token pricing against your active Google Gemini billing tier. Values are in USD per 1,000,000 tokens.
                </p>
              </div>
              <span
                className={`admin-badge ${
                  summary.settings.pricing_configured ? 'success' : 'danger'
                }`}
              >
                {summary.settings.pricing_configured ? 'Pricing Configured' : 'Pricing Required'}
              </span>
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
                  Blocks new AI calls once daily spend + active reservations reach this cap.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="monthly-cap-input">Monthly Spend Cap (USD)</label>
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
                  Calendar-month ceiling across all visitor sessions and operations.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="input-cost-input">Input Cost / 1M Tokens (USD)</label>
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
                  Applied to prompt + context input tokens reported by the provider.
                </span>
              </div>

              <div className="admin-field">
                <label htmlFor="output-cost-input">Output Cost / 1M Tokens (USD)</label>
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
                  Applied to generated response tokens and worst-case pre-call reservations.
                </span>
              </div>

              <div className="admin-form-actions">
                <span className="admin-muted">
                  {isAdmin
                    ? 'Changes apply immediately to new provider requests and are recorded in the audit log.'
                    : 'Read-only view. Only administrators can modify spending caps or token pricing.'}
                </span>
                {isAdmin && (
                  <button className="admin-btn primary" disabled={saving} type="submit">
                    {saving ? 'Saving…' : 'Save Thresholds & Pricing'}
                  </button>
                )}
              </div>
            </form>
          </section>
        </>
      )}
    </div>
  );
}

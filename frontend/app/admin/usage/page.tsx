'use client';

import { FormEvent, useEffect, useState } from 'react';
import {
  AIUsageSummaryResponse,
  AdminApiError,
  AdminUser,
  adminFetch,
} from '../lib';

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
    if (!summary) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify({ paused: !summary.settings.paused }),
      });
      setNotice(
        !summary.settings.paused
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
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, number> = {};
      if (dailyCap.trim() !== '') payload.daily_cap_usd = Number(dailyCap);
      if (monthlyCap.trim() !== '') payload.monthly_cap_usd = Number(monthlyCap);
      if (inputCost.trim() !== '') payload.input_cost_per_1m_tokens = Number(inputCost);
      if (outputCost.trim() !== '') payload.output_cost_per_1m_tokens = Number(outputCost);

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

  return (
    <div className="admin-page">
      <div className="admin-header">
        <div>
          <h1>AI Usage &amp; Spending Controls</h1>
          <p className="admin-sub">
            Monitor provider requests, tokens, estimated spend, rate-limit events, and emergency pause controls.
          </p>
        </div>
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

      {error && <p className="admin-alert error">{error}</p>}
      {notice && <p className="admin-alert info">{notice}</p>}

      {loading || !summary ? (
        <div className="admin-card">Loading AI usage summary…</div>
      ) : (
        <>
          {!summary.settings.pricing_configured && (
            <div className="admin-alert error">
              <strong>Token pricing not configured:</strong>{' '}
              {summary.settings.pricing_reason ?? 'Configure input and output token pricing below.'}{' '}
              Spending protection fails closed until valid pricing is set.
            </div>
          )}

          {summary.settings.paused && (
            <div className="admin-alert error">
              <strong>Emergency AI Pause is ACTIVE:</strong> All new provider calls are blocked while existing conversations and handoffs remain available.
            </div>
          )}

          {summary.month.unknown_usage_calls > 0 && (
            <div className="admin-alert info">
              <strong>Review needed:</strong> {summary.month.unknown_usage_calls} completed provider call(s) this month returned without token usage metadata. Conservative reserved costs were retained in spend totals.
            </div>
          )}

          <div className="admin-kpi-grid">
            <div className="admin-kpi-card">
              <span>Today&apos;s Spend</span>
              <strong>${summary.today.estimated_cost_usd.toFixed(4)}</strong>
              <small>
                Cap: ${summary.settings.daily_cap_usd.toFixed(2)} · Pending: ${summary.today.reserved_cost_usd.toFixed(4)}
              </small>
            </div>
            <div className="admin-kpi-card">
              <span>Month Spend</span>
              <strong>${summary.month.estimated_cost_usd.toFixed(4)}</strong>
              <small>Cap: ${summary.settings.monthly_cap_usd.toFixed(2)}</small>
            </div>
            <div className="admin-kpi-card">
              <span>Today&apos;s Requests</span>
              <strong>{summary.today.requests}</strong>
              <small>
                {summary.today.completed} ok · {summary.today.failed} failed · {summary.today.rate_limit_rejections} rate-limited
              </small>
            </div>
            <div className="admin-kpi-card">
              <span>Month Tokens</span>
              <strong>{summary.month.total_tokens.toLocaleString()}</strong>
              <small>
                In: {summary.month.input_tokens.toLocaleString()} · Out: {summary.month.output_tokens.toLocaleString()}
              </small>
            </div>
          </div>

          <div className="admin-card">
            <h2>Provider &amp; Operation Breakdown (This Month)</h2>
            {summary.breakdown.length === 0 ? (
              <p className="admin-muted">No provider calls recorded this month.</p>
            ) : (
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Model</th>
                      <th>Operation</th>
                      <th>Requests</th>
                      <th>Failed</th>
                      <th>Tokens</th>
                      <th>Est. Spend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.breakdown.map((row) => (
                      <tr key={`${row.provider}-${row.model}-${row.operation}`}>
                        <td>{row.provider}</td>
                        <td><code>{row.model}</code></td>
                        <td>{row.operation}</td>
                        <td>{row.requests}</td>
                        <td>{row.failed}</td>
                        <td>{row.total_tokens.toLocaleString()}</td>
                        <td>${row.estimated_cost_usd.toFixed(5)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="admin-card">
            <h2>Spending Thresholds &amp; Provider Token Pricing</h2>
            <p className="admin-muted">
              Verify token pricing against your active Google Gemini billing tier. Values are in USD per 1,000,000 tokens.
            </p>
            <form className="admin-form-grid" onSubmit={(e) => void saveSettings(e)}>
              <label>
                <span>Daily Spend Cap (USD)</span>
                <input
                  disabled={!isAdmin || saving}
                  min="0"
                  onChange={(e) => setDailyCap(e.target.value)}
                  step="0.01"
                  type="number"
                  value={dailyCap}
                />
              </label>
              <label>
                <span>Monthly Spend Cap (USD)</span>
                <input
                  disabled={!isAdmin || saving}
                  min="0"
                  onChange={(e) => setMonthlyCap(e.target.value)}
                  step="0.01"
                  type="number"
                  value={monthlyCap}
                />
              </label>
              <label>
                <span>Input Cost / 1M Tokens (USD)</span>
                <input
                  disabled={!isAdmin || saving}
                  min="0.0001"
                  onChange={(e) => setInputCost(e.target.value)}
                  placeholder="e.g. 0.10"
                  step="0.0001"
                  type="number"
                  value={inputCost}
                />
              </label>
              <label>
                <span>Output Cost / 1M Tokens (USD)</span>
                <input
                  disabled={!isAdmin || saving}
                  min="0.0001"
                  onChange={(e) => setOutputCost(e.target.value)}
                  placeholder="e.g. 0.40"
                  step="0.0001"
                  type="number"
                  value={outputCost}
                />
              </label>
              {isAdmin && (
                <div>
                  <button className="admin-btn primary" disabled={saving} type="submit">
                    {saving ? 'Saving…' : 'Save Thresholds & Pricing'}
                  </button>
                </div>
              )}
            </form>
          </div>
        </>
      )}
    </div>
  );
}

'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';

import {
  AlertBanner,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AIUsageAuditHistoryResponse,
  AIUsageSettingsUpdatePayload,
  AIUsageSummaryResponse,
  AdminApiError,
  AdminUser,
  adminFetch,
} from '../lib';
import { AIProviderConfigSection } from './AIProviderConfigSection';
import { SpendingAuditHistorySection } from './SpendingAuditHistorySection';
import { SpendingControlsSection } from './SpendingControlsSection';
import { UsageKpiSection } from './UsageKpiSection';

export default function AdminUsagePage() {
  const [summary, setSummary] = useState<AIUsageSummaryResponse | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [auditHistory, setAuditHistory] =
    useState<AIUsageAuditHistoryResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [dailyCap, setDailyCap] = useState('');
  const [monthlyCap, setMonthlyCap] = useState('');
  const [perConversationCap, setPerConversationCap] = useState('');
  const [perConversationUnlimited, setPerConversationUnlimited] =
    useState(true);
  const [warningThresholdPct, setWarningThresholdPct] = useState('85');
  const [inputCost, setInputCost] = useState('');
  const [outputCost, setOutputCost] = useState('');

  const [pendingPauseNext, setPendingPauseNext] = useState<boolean | null>(
    null,
  );
  const [pendingProtectionNext, setPendingProtectionNext] = useState<
    boolean | null
  >(null);
  const [pendingZeroCapPayload, setPendingZeroCapPayload] =
    useState<AIUsageSettingsUpdatePayload | null>(null);

  const loadAuditHistory = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const historyData = await adminFetch<AIUsageAuditHistoryResponse>(
        '/api/admin/ai-usage/audit-history?limit=15',
      );
      setAuditHistory(historyData);
    } catch (err) {
      setAuditError(
        err instanceof AdminApiError
          ? err.message
          : 'Failed to load configuration history.',
      );
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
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
      if (usageData.settings.per_conversation_cap_usd === null) {
        setPerConversationUnlimited(true);
        setPerConversationCap('');
      } else {
        setPerConversationUnlimited(false);
        setPerConversationCap(
          String(usageData.settings.per_conversation_cap_usd),
        );
      }
      setWarningThresholdPct(String(usageData.settings.warning_threshold_pct));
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

      if (userData.role === 'admin') {
        void loadAuditHistory();
      }
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Failed to load AI usage.',
      );
    } finally {
      setLoading(false);
    }
  }, [loadAuditHistory]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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

  async function executeToggleProtection(nextEnabled: boolean) {
    if (!summary || !isAdmin || saving) return;
    setPendingProtectionNext(null);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify({ spending_protection_enabled: nextEnabled }),
      });
      setNotice(
        nextEnabled
          ? 'Automatic AI spending protection enabled.'
          : 'Automatic AI spending protection disabled. Emergency pause remains independent.',
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update spending protection.',
      );
    } finally {
      setSaving(false);
    }
  }

  async function submitSettingsPayload(payload: AIUsageSettingsUpdatePayload) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await adminFetch('/api/admin/ai-usage/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setNotice('Spending limits, warning threshold, and token pricing saved.');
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

    const payload: AIUsageSettingsUpdatePayload = {};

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

    if (perConversationUnlimited) {
      payload.per_conversation_cap_usd = null;
    } else {
      if (perConversationCap.trim() === '') {
        setError(
          'Enter a per-conversation spend cap in USD, or select Unlimited.',
        );
        return;
      }
      const value = Number(perConversationCap);
      if (!Number.isFinite(value) || value < 0) {
        setError(
          'Per-conversation spend cap must be a finite non-negative number.',
        );
        return;
      }
      payload.per_conversation_cap_usd = value;
    }

    if (warningThresholdPct.trim() !== '') {
      const value = Number(warningThresholdPct);
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        setError('Warning threshold must be an integer from 1 to 100.');
        return;
      }
      payload.warning_threshold_pct = value;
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
      setError('Enter at least one spending setting value before saving.');
      return;
    }

    if (
      payload.daily_cap_usd === 0 ||
      payload.monthly_cap_usd === 0 ||
      payload.per_conversation_cap_usd === 0
    ) {
      setPendingZeroCapPayload(payload);
      return;
    }

    await submitSettingsPayload(payload);
  }

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          <div className="admin-actions-row">
            {summary && (
              <>
                <Badge dot tone={summary.settings.paused ? 'danger' : 'success'}>
                  {summary.settings.paused ? 'AI Paused' : 'AI Active'}
                </Badge>
                <Badge
                  dot
                  tone={
                    summary.settings.spending_protection_enabled
                      ? 'success'
                      : 'warning'
                  }
                >
                  {summary.settings.spending_protection_enabled
                    ? 'Protection On'
                    : 'Protection Off'}
                </Badge>
              </>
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
        description="Monitor AI usage, pending reservations, spending limits, emergency pause controls, and configuration history."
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
          {summary.settings.paused && (
            <AlertBanner title="Emergency AI Pause is ACTIVE:" tone="error">
              All new AI provider calls are blocked regardless of spending
              protection settings. Existing conversations and handoffs remain
              available.
            </AlertBanner>
          )}

          {!summary.settings.spending_protection_enabled && (
            <AlertBanner
              role="status"
              title="Automatic spending protection is disabled:"
              tone="warning"
            >
              Daily, monthly, and per-conversation USD caps are not enforced
              while spending protection is disabled. Emergency AI Pause still
              operates independently.
            </AlertBanner>
          )}

          {summary.settings.spending_protection_enabled &&
            !summary.settings.pricing_configured && (
              <AlertBanner title="Token pricing not configured:" tone="error">
                {summary.settings.pricing_reason ??
                  'Configure input and output token pricing below.'}{' '}
                Spending protection fails closed until valid pricing is set.
              </AlertBanner>
            )}

          {summary.limits.daily.limit_reached && (
            <AlertBanner title="Daily spending limit reached:" tone="error">
              Today&apos;s AI spend (${summary.limits.daily.used_usd.toFixed(4)}
              , including pending reservations) has reached the $
              {summary.limits.daily.cap_usd.toFixed(2)} daily cap. Visitor
              messages are still saved while new AI calls are blocked.
            </AlertBanner>
          )}
          {!summary.limits.daily.limit_reached &&
            summary.limits.daily.warning_reached && (
              <AlertBanner
                role="status"
                title="Daily spending warning:"
                tone="warning"
              >
                Today&apos;s AI spend is at {summary.limits.daily.used_pct}% of
                the ${summary.limits.daily.cap_usd.toFixed(2)} daily cap
                (warning threshold: {summary.limits.daily.warning_threshold_pct}
                %).
              </AlertBanner>
            )}

          {summary.limits.monthly.limit_reached && (
            <AlertBanner title="Monthly spending limit reached:" tone="error">
              Month-to-date AI spend ($
              {summary.limits.monthly.used_usd.toFixed(4)}, including pending
              reservations) has reached the $
              {summary.limits.monthly.cap_usd.toFixed(2)} monthly cap.
            </AlertBanner>
          )}
          {!summary.limits.monthly.limit_reached &&
            summary.limits.monthly.warning_reached && (
              <AlertBanner
                role="status"
                title="Monthly spending warning:"
                tone="warning"
              >
                Month-to-date AI spend is at {summary.limits.monthly.used_pct}%
                of the ${summary.limits.monthly.cap_usd.toFixed(2)} monthly cap
                (warning threshold:{' '}
                {summary.limits.monthly.warning_threshold_pct}%).
              </AlertBanner>
            )}

          {summary.limits.per_conversation.limit_reached && (
            <AlertBanner
              title="Per-conversation limit reached:"
              tone="error"
            >
              {summary.limits.per_conversation.conversations_at_limit} active
              conversation(s) reached the $
              {summary.limits.per_conversation.cap_usd?.toFixed(2)}{' '}
              per-conversation lifetime cap.
            </AlertBanner>
          )}
          {!summary.limits.per_conversation.limit_reached &&
            summary.limits.per_conversation.warning_reached && (
              <AlertBanner
                role="status"
                title="Per-conversation warning:"
                tone="warning"
              >
                {summary.limits.per_conversation.conversations_at_warning}{' '}
                active conversation(s) reached the{' '}
                {summary.limits.per_conversation.warning_threshold_pct}% warning
                threshold (peak lifetime spend: $
                {summary.limits.per_conversation.max_conversation_spend_usd.toFixed(
                  4,
                )}
                ).
              </AlertBanner>
            )}

          {summary.month.unknown_usage_calls > 0 && (
            <AlertBanner role="status" title="Review needed:" tone="warning">
              {summary.month.unknown_usage_calls} completed provider call(s)
              this month returned without token usage metadata. Conservative
              reserved costs were retained in spend totals.
            </AlertBanner>
          )}

          <UsageKpiSection summary={summary} />

          <SpendingControlsSection
            dailyCap={dailyCap}
            inputCost={inputCost}
            isAdmin={isAdmin}
            monthlyCap={monthlyCap}
            onDailyCapChange={setDailyCap}
            onInputCostChange={setInputCost}
            onMonthlyCapChange={setMonthlyCap}
            onOutputCostChange={setOutputCost}
            onPerConversationCapChange={setPerConversationCap}
            onPerConversationUnlimitedChange={setPerConversationUnlimited}
            onRequestToggleProtection={setPendingProtectionNext}
            onSubmit={(e) => void saveSettings(e)}
            onWarningThresholdPctChange={setWarningThresholdPct}
            outputCost={outputCost}
            perConversationCap={perConversationCap}
            perConversationUnlimited={perConversationUnlimited}
            saving={saving}
            settings={summary.settings}
            warningThresholdPct={warningThresholdPct}
          />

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

          {isAdmin && <AIProviderConfigSection />}

          {isAdmin && (
            <SpendingAuditHistorySection
              error={auditError}
              history={auditHistory}
              loading={auditLoading}
              onRefresh={() => void loadAuditHistory()}
            />
          )}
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
        confirmLabel={
          pendingProtectionNext
            ? 'Enable Spending Protection'
            : 'Disable Spending Protection'
        }
        consequence={
          pendingProtectionNext
            ? 'Daily, monthly, and per-conversation USD caps will immediately be enforced on new AI requests.'
            : 'Daily, monthly, and per-conversation USD caps will no longer block AI provider calls. Emergency AI Pause remains independent.'
        }
        description={
          pendingProtectionNext
            ? 'Enable automatic AI spending protection?'
            : 'Disable automatic AI spending protection?'
        }
        onCancel={() => setPendingProtectionNext(null)}
        onConfirm={() => {
          if (pendingProtectionNext !== null) {
            void executeToggleProtection(pendingProtectionNext);
          }
        }}
        open={pendingProtectionNext !== null}
        title={
          pendingProtectionNext
            ? 'Enable Spending Protection'
            : 'Disable Spending Protection'
        }
        tone={pendingProtectionNext ? 'primary' : 'danger'}
      />

      <ConfirmDialog
        busy={saving}
        cancelLabel="Cancel"
        confirmLabel="Save $0.00 cap"
        consequence="A $0.00 spending cap immediately blocks new AI provider calls for that scope until the cap is raised or protection is disabled."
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

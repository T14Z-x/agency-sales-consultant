'use client';

import { FormEvent } from 'react';

import { AlertBanner, Badge, Button } from '../../../components/ui';
import { AIUsageSettings } from '../lib';

type SpendingControlsSectionProps = {
  isAdmin: boolean;
  saving: boolean;
  settings: AIUsageSettings;
  dailyCap: string;
  monthlyCap: string;
  perConversationCap: string;
  perConversationUnlimited: boolean;
  warningThresholdPct: string;
  inputCost: string;
  outputCost: string;
  onDailyCapChange: (value: string) => void;
  onMonthlyCapChange: (value: string) => void;
  onPerConversationCapChange: (value: string) => void;
  onPerConversationUnlimitedChange: (unlimited: boolean) => void;
  onWarningThresholdPctChange: (value: string) => void;
  onInputCostChange: (value: string) => void;
  onOutputCostChange: (value: string) => void;
  onRequestToggleProtection: (nextEnabled: boolean) => void;
  onSubmit: (event: FormEvent) => void;
};

export function SpendingControlsSection({
  isAdmin,
  saving,
  settings,
  dailyCap,
  monthlyCap,
  perConversationCap,
  perConversationUnlimited,
  warningThresholdPct,
  inputCost,
  outputCost,
  onDailyCapChange,
  onMonthlyCapChange,
  onPerConversationCapChange,
  onPerConversationUnlimitedChange,
  onWarningThresholdPctChange,
  onInputCostChange,
  onOutputCostChange,
  onRequestToggleProtection,
  onSubmit,
}: SpendingControlsSectionProps) {
  const parsedDaily = dailyCap.trim() === '' ? null : Number(dailyCap);
  const parsedMonthly = monthlyCap.trim() === '' ? null : Number(monthlyCap);
  const monthlyLowerThanDaily =
    parsedDaily !== null &&
    parsedMonthly !== null &&
    Number.isFinite(parsedDaily) &&
    Number.isFinite(parsedMonthly) &&
    parsedMonthly >= 0 &&
    parsedDaily >= 0 &&
    parsedMonthly < parsedDaily;

  return (
    <section className="admin-card">
      <div className="admin-card-head">
        <div>
          <h2>Spending Protection, Caps &amp; Token Pricing</h2>
          <p className="admin-card-sub">
            Configure automatic spending limits, warning thresholds, and
            verified USD pricing per 1,000,000 tokens.
          </p>
        </div>
        <div className="admin-actions-row">
          <Badge
            dot
            tone={settings.spending_protection_enabled ? 'success' : 'warning'}
          >
            {settings.spending_protection_enabled
              ? 'Protection Enabled'
              : 'Protection Disabled'}
          </Badge>
          <Badge dot tone={settings.pricing_configured ? 'success' : 'danger'}>
            {settings.pricing_configured
              ? 'Pricing Configured'
              : 'Pricing Required'}
          </Badge>
        </div>
      </div>

      {!isAdmin ? (
        <div className="admin-readonly-panel">
          <dl className="admin-dl">
            <dt>Spending Protection</dt>
            <dd>
              <Badge
                dot
                tone={
                  settings.spending_protection_enabled ? 'success' : 'warning'
                }
              >
                {settings.spending_protection_enabled ? 'Enabled' : 'Disabled'}
              </Badge>
            </dd>
            <dt>Emergency Pause</dt>
            <dd>
              <Badge dot tone={settings.paused ? 'danger' : 'success'}>
                {settings.paused ? 'Paused' : 'Active'}
              </Badge>
            </dd>
            <dt>Daily Spend Cap</dt>
            <dd>${settings.daily_cap_usd.toFixed(2)}</dd>
            <dt>Monthly Spend Cap</dt>
            <dd>${settings.monthly_cap_usd.toFixed(2)}</dd>
            <dt>Per-Conversation Cap</dt>
            <dd>
              {settings.per_conversation_cap_usd === null
                ? 'Unlimited (bounded by daily/monthly caps)'
                : `$${settings.per_conversation_cap_usd.toFixed(2)} (lifetime)`}
            </dd>
            <dt>Warning Threshold</dt>
            <dd>{settings.warning_threshold_pct}%</dd>
            <dt>Input Cost / 1M Tokens</dt>
            <dd>
              {settings.input_cost_per_1m_tokens !== null
                ? `$${settings.input_cost_per_1m_tokens}`
                : 'Not configured'}
            </dd>
            <dt>Output Cost / 1M Tokens</dt>
            <dd>
              {settings.output_cost_per_1m_tokens !== null
                ? `$${settings.output_cost_per_1m_tokens}`
                : 'Not configured'}
            </dd>
          </dl>
          <p className="admin-muted">
            Read-only view. Only agency administrators can modify spending
            protection, caps, warning thresholds, or token pricing.
          </p>
        </div>
      ) : (
        <>
          <div className="admin-protection-bar">
            <div>
              <strong>Automatic Spending Protection</strong>
              <p className="admin-field-hint">
                Enforces daily, monthly, and per-conversation USD caps and
                requires valid token pricing. Independent of Emergency AI Pause,
                which always blocks all provider calls when active.
              </p>
            </div>
            <Button
              disabled={saving}
              onClick={() =>
                onRequestToggleProtection(!settings.spending_protection_enabled)
              }
              variant={
                settings.spending_protection_enabled ? 'danger' : 'primary'
              }
            >
              {settings.spending_protection_enabled
                ? 'Disable Spending Protection'
                : 'Enable Spending Protection'}
            </Button>
          </div>

          {monthlyLowerThanDaily && (
            <AlertBanner
              role="status"
              title="Monthly cap is lower than daily cap:"
              tone="warning"
            >
              This configuration is allowed, but the monthly ceiling ($
              {parsedMonthly.toFixed(2)}) may stop AI spending before the daily
              cap (${parsedDaily.toFixed(2)}) is reached.
            </AlertBanner>
          )}

          <form
            className="admin-form-grid"
            noValidate
            onSubmit={onSubmit}
          >
            <div className="admin-field">
              <label htmlFor="daily-cap-input">Daily Spend Cap (USD)</label>
              <input
                className="admin-input"
                disabled={saving}
                id="daily-cap-input"
                min="0"
                onChange={(e) => onDailyCapChange(e.target.value)}
                step="0.01"
                type="number"
                value={dailyCap}
              />
              <span className="admin-field-hint">
                Blocks new AI calls once daily spend + active reservations reach
                this cap.
              </span>
            </div>

            <div className="admin-field">
              <label htmlFor="monthly-cap-input">Monthly Spend Cap (USD)</label>
              <input
                className="admin-input"
                disabled={saving}
                id="monthly-cap-input"
                min="0"
                onChange={(e) => onMonthlyCapChange(e.target.value)}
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
              <label htmlFor="conversation-cap-input">
                Per-Conversation Spend Cap (USD)
              </label>
              <input
                className="admin-input"
                disabled={saving || perConversationUnlimited}
                id="conversation-cap-input"
                min="0"
                onChange={(e) => onPerConversationCapChange(e.target.value)}
                placeholder={
                  perConversationUnlimited ? 'Unlimited' : 'e.g. 0.50'
                }
                step="0.01"
                type="number"
                value={perConversationUnlimited ? '' : perConversationCap}
              />
              <label
                className="admin-check-label admin-inline-check"
                htmlFor="conversation-unlimited-toggle"
              >
                <input
                  checked={perConversationUnlimited}
                  disabled={saving}
                  id="conversation-unlimited-toggle"
                  onChange={(e) =>
                    onPerConversationUnlimitedChange(e.target.checked)
                  }
                  type="checkbox"
                />
                <span>Unlimited per-conversation spend</span>
              </label>
              <span className="admin-field-hint">
                {perConversationUnlimited
                  ? 'Unlimited: individual conversations have no separate cap and are bounded only by daily and monthly limits.'
                  : 'Enforced across the full lifetime of each conversation. Visitor messages are still saved if the cap is reached.'}
              </span>
            </div>

            <div className="admin-field">
              <label htmlFor="warning-threshold-input">
                Warning Threshold (%)
              </label>
              <input
                className="admin-input"
                disabled={saving}
                id="warning-threshold-input"
                max="100"
                min="1"
                onChange={(e) => onWarningThresholdPctChange(e.target.value)}
                step="1"
                type="number"
                value={warningThresholdPct}
              />
              <span className="admin-field-hint">
                Integer from 1 to 100 (default 85%). Applied consistently to
                daily, monthly, and per-conversation limits.
              </span>
            </div>

            <div className="admin-field">
              <label htmlFor="input-cost-input">
                Input Cost / 1M Tokens (USD)
              </label>
              <input
                className="admin-input"
                disabled={saving}
                id="input-cost-input"
                min="0.0001"
                onChange={(e) => onInputCostChange(e.target.value)}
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
                disabled={saving}
                id="output-cost-input"
                min="0.0001"
                onChange={(e) => onOutputCostChange(e.target.value)}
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
                Changes apply immediately to new provider requests and are
                recorded in the configuration history below.
              </span>
              <Button
                disabled={saving}
                loading={saving}
                type="submit"
                variant="primary"
              >
                {saving ? 'Saving…' : 'Save Spending Settings'}
              </Button>
            </div>
          </form>
        </>
      )}
    </section>
  );
}

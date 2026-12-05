'use client';

import Link from 'next/link';

import {
  AlertBanner,
  Badge,
  Button,
  EmptyState,
} from '../../../components/ui';
import {
  AIUsageAuditChange,
  AIUsageAuditHistoryResponse,
  formatTimestamp,
} from '../lib';

type SpendingAuditHistorySectionProps = {
  history: AIUsageAuditHistoryResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
};

const FIELD_LABELS: Record<string, string> = {
  paused: 'Emergency Pause',
  spending_protection_enabled: 'Spending Protection',
  daily_cap_usd: 'Daily Cap',
  monthly_cap_usd: 'Monthly Cap',
  per_conversation_cap_usd: 'Per-Conversation Cap',
  warning_threshold_pct: 'Warning Threshold',
  input_cost_per_1m_tokens: 'Input Cost / 1M',
  output_cost_per_1m_tokens: 'Output Cost / 1M',
};

function formatFieldValue(field: string, value: unknown): string {
  if (field === 'per_conversation_cap_usd' && value === null) {
    return 'Unlimited';
  }
  if (value === null || value === undefined) {
    return 'Not set';
  }
  if (field === 'paused') {
    return value ? 'Paused' : 'Active';
  }
  if (field === 'spending_protection_enabled') {
    return value ? 'Enabled' : 'Disabled';
  }
  if (field === 'warning_threshold_pct' && typeof value === 'number') {
    return `${value}%`;
  }
  if (
    (field === 'daily_cap_usd' ||
      field === 'monthly_cap_usd' ||
      field === 'per_conversation_cap_usd') &&
    typeof value === 'number'
  ) {
    return `$${value.toFixed(2)}`;
  }
  if (
    (field === 'input_cost_per_1m_tokens' ||
      field === 'output_cost_per_1m_tokens') &&
    typeof value === 'number'
  ) {
    return `$${value}`;
  }
  return String(value);
}

function extractChanges(
  metadata: Record<string, unknown> | null,
): Array<{ field: string; previous: unknown; next: unknown }> {
  if (!metadata) return [];
  const rawChanges = metadata.changes;
  if (
    typeof rawChanges === 'object' &&
    rawChanges !== null &&
    !Array.isArray(rawChanges)
  ) {
    return Object.entries(rawChanges as Record<string, AIUsageAuditChange>)
      .filter(([field]) => field in FIELD_LABELS)
      .map(([field, diff]) => ({
        field,
        previous: diff?.previous,
        next: diff?.new,
      }));
  }
  return Object.entries(metadata)
    .filter(([field]) => field in FIELD_LABELS)
    .map(([field, val]) => ({
      field,
      previous: undefined,
      next: val,
    }));
}

export function SpendingAuditHistorySection({
  history,
  loading,
  error,
  onRefresh,
}: SpendingAuditHistorySectionProps) {
  return (
    <section className="admin-table-wrap">
      <div className="admin-table-head">
        <div>
          <h2>Configuration History</h2>
          <p className="admin-card-sub">
            Recent administrator changes to AI spending protection, caps,
            warning thresholds, and token pricing.
          </p>
        </div>
        <div className="admin-actions-row">
          {history && (
            <Badge tone="neutral">
              {history.total} change{history.total === 1 ? '' : 's'}
            </Badge>
          )}
          <Button
            disabled={loading}
            onClick={onRefresh}
            size="sm"
            variant="secondary"
          >
            {loading ? 'Refreshing…' : 'Refresh History'}
          </Button>
          <Link className="admin-btn admin-btn-sm" href="/admin/audit">
            Full Audit Log
          </Link>
        </div>
      </div>

      {error && (
        <div className="admin-table-alert">
          <AlertBanner tone="error">{error}</AlertBanner>
        </div>
      )}

      {loading && !history ? (
        <p className="admin-empty" role="status">
          Loading configuration history…
        </p>
      ) : !history || history.items.length === 0 ? (
        <div className="admin-table-empty">
          <EmptyState
            description="Changes to spending protection, caps, warning thresholds, or pricing will appear here."
            title="No spending configuration changes recorded yet."
          />
        </div>
      ) : (
        <div className="admin-table-scroll">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Administrator</th>
                <th>Changes</th>
              </tr>
            </thead>
            <tbody>
              {history.items.map((item) => {
                const diffs = extractChanges(item.metadata);
                return (
                  <tr key={item.id}>
                    <td className="admin-timestamp">
                      {formatTimestamp(item.created_at)}
                    </td>
                    <td>
                      <div>{item.actor_name ?? 'System'}</div>
                      {item.actor_email && (
                        <div className="admin-mono">{item.actor_email}</div>
                      )}
                    </td>
                    <td>
                      {diffs.length === 0 ? (
                        <span className="admin-muted">No recorded diffs</span>
                      ) : (
                        <ul className="admin-audit-diff-list">
                          {diffs.map(({ field, previous, next }) => (
                            <li key={field}>
                              <span className="admin-audit-field">
                                {FIELD_LABELS[field]}:
                              </span>{' '}
                              {previous !== undefined ? (
                                <>
                                  <span className="admin-muted">
                                    {formatFieldValue(field, previous)}
                                  </span>{' '}
                                  <span aria-hidden="true">→</span>{' '}
                                  <strong>
                                    {formatFieldValue(field, next)}
                                  </strong>
                                </>
                              ) : (
                                <strong>{formatFieldValue(field, next)}</strong>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

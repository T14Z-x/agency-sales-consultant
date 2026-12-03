'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AdminApiError,
  AuditLogList,
  adminFetch,
  formatTimestamp,
} from '../lib';

function actionTone(action: string): BadgeTone {
  const lower = action.toLowerCase();
  if (
    lower.includes('delete') ||
    lower.includes('revoke') ||
    lower.includes('deactivate') ||
    lower.includes('pause')
  ) {
    return 'danger';
  }
  if (
    lower.includes('approve') ||
    lower.includes('publish') ||
    lower.includes('create')
  ) {
    return 'success';
  }
  if (lower.includes('rollback') || lower.includes('reset')) {
    return 'warning';
  }
  if (lower.includes('login') || lower.includes('logout')) {
    return 'neutral';
  }
  return 'info';
}

export default function AdminAuditPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [data, setData] = useState<AuditLogList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    adminFetch<AuditLogList>('/api/admin/audit-logs')
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof AdminApiError && err.status === 401) {
          if (!redirectedRef.current) {
            redirectedRef.current = true;
            router.replace('/admin/login');
          }
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Could not load audit logs',
        );
      })
      .finally(() => {
        if (!cancelled && !redirectedRef.current) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const actionTypes = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.items.map((item) => item.action))).sort();
  }, [data]);

  const filteredItems = useMemo(() => {
    if (!data) return [];
    const normalizedQuery = query.trim().toLowerCase();
    return data.items.filter((item) => {
      if (actionFilter && item.action !== actionFilter) return false;
      if (!normalizedQuery) return true;
      const haystack = [
        item.actor_name,
        item.actor_email,
        item.action,
        item.entity_type,
        item.entity_id,
        item.metadata ? JSON.stringify(item.metadata) : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [data, query, actionFilter]);

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          data ? (
            <Badge tone="neutral">
              {filteredItems.length} event{filteredItems.length === 1 ? '' : 's'}
            </Badge>
          ) : undefined
        }
        description="Record of admin sign-ins, sign-outs, and destructive actions."
        title="Audit Log"
      />

      {data && data.items.length > 0 && (
        <div className="admin-filter-card">
          <div className="admin-filters">
            <label className="sr-only" htmlFor="audit-search">
              Filter audit events
            </label>
            <input
              aria-label="Filter audit events"
              className="admin-input"
              id="audit-search"
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by actor, action, entity, or metadata…"
              value={query}
            />
            <label className="sr-only" htmlFor="audit-action-filter">
              Filter by action type
            </label>
            <select
              aria-label="Filter by action type"
              className="admin-select"
              id="audit-action-filter"
              onChange={(e) => setActionFilter(e.target.value)}
              value={actionFilter}
            >
              <option value="">All actions</option>
              {actionTypes.map((action) => (
                <option key={action} value={action}>
                  Action: {action}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {error && <AlertBanner tone="error">{error}</AlertBanner>}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading audit logs…
          </p>
        ) : !data ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Unable to load audit log events."
              title="Audit logs are unavailable."
            />
          </div>
        ) : data.items.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Administrative sign-ins, configuration changes, and destructive actions will be recorded here."
              title="No audit events recorded yet."
            />
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Try clearing your search filter to see all recorded events."
              title="No matching audit events."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => (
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
                      <Badge dot tone={actionTone(item.action)}>
                        {item.action}
                      </Badge>
                    </td>
                    <td className="admin-mono">
                      {item.entity_type}:{item.entity_id.slice(0, 10)}
                    </td>
                    <td className="admin-mono">
                      {item.metadata ? JSON.stringify(item.metadata) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

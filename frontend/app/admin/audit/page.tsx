'use client';

import { useEffect, useState } from 'react';

import { AuditLogList, adminFetch, formatTimestamp } from '../lib';

export default function AdminAuditPage() {
  const [data, setData] = useState<AuditLogList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<AuditLogList>('/api/admin/audit-logs')
      .then(setData)
      .catch((err) =>
        setError(
          err instanceof Error ? err.message : 'Could not load audit logs',
        ),
      );
  }, []);

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Audit Log</h1>
          <p>Record of admin sign-ins, sign-outs, and destructive actions.</p>
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="admin-table-wrap">
        {!data ? (
          <p className="admin-empty">Loading audit logs…</p>
        ) : data.items.length === 0 ? (
          <p className="admin-empty">No audit events recorded yet.</p>
        ) : (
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
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td className="admin-mono">
                    {formatTimestamp(item.created_at)}
                  </td>
                  <td>
                    <div>{item.actor_name ?? 'System'}</div>
                    {item.actor_email && (
                      <div className="admin-mono">{item.actor_email}</div>
                    )}
                  </td>
                  <td>
                    <span className="admin-badge accent">{item.action}</span>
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
        )}
      </div>
    </div>
  );
}

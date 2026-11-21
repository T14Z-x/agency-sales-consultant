'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { HandoffItem, adminFetch, formatTimestamp } from '../lib';

const REASON_LABELS: Record<string, string> = {
  human_requested: 'Human Requested',
  quote_requested: 'Quote / Retainer',
  discovery_required: 'Discovery Scoping',
  other: 'Other',
};

export default function AdminHandoffsPage() {
  const [handoffs, setHandoffs] = useState<HandoffItem[]>([]);
  const [filterStatus, setFilterStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noteEdits, setNoteEdits] = useState<Record<string, string>>({});

  const loadHandoffs = useCallback(async () => {
    setLoading(true);
    setError(null);
    const qs = filterStatus ? `?status=${filterStatus}` : '';
    try {
      const items = await adminFetch<HandoffItem[]>(`/api/admin/handoffs${qs}`);
      setHandoffs(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load handoffs');
    } finally {
      setLoading(false);
    }
  }, [filterStatus]);

  useEffect(() => {
    void loadHandoffs();
  }, [loadHandoffs]);

  async function updateStatus(
    handoffId: string,
    status: 'open' | 'in_progress' | 'resolved',
  ) {
    setError(null);
    try {
      await adminFetch(`/api/admin/handoffs/${handoffId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          resolution_note: noteEdits[handoffId] ?? undefined,
        }),
      });
      await loadHandoffs();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not update handoff',
      );
    }
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Human Handoff Queue</h1>
          <p>
            Prospect requests for a human, quotes/retainers, and CRM/ERP/AI
            discovery scoping.
          </p>
        </div>
      </header>

      <div className="admin-filters">
        <select
          aria-label="Filter by status"
          className="admin-select"
          onChange={(e) => setFilterStatus(e.target.value)}
          value={filterStatus}
        >
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In progress</option>
          <option value="resolved">Resolved</option>
        </select>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty">Loading handoffs…</p>
        ) : handoffs.length === 0 ? (
          <p className="admin-empty">No handoff requests yet.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Reason &amp; Links</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Resolution Note &amp; Actions</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {handoffs.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="admin-badge accent">
                      {REASON_LABELS[item.reason] ?? item.reason}
                    </span>
                    <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                      <Link
                        className="admin-link"
                        href={`/admin/conversations/${item.conversation_id}`}
                      >
                        Chat
                      </Link>
                      {item.lead_id && (
                        <Link
                          className="admin-link"
                          href={`/admin/leads/${item.lead_id}`}
                        >
                          Lead Profile
                        </Link>
                      )}
                    </div>
                    {item.notes && (
                      <div
                        style={{
                          color: 'var(--ad-muted)',
                          fontSize: '0.8rem',
                          marginTop: 5,
                        }}
                      >
                        {item.notes}
                      </div>
                    )}
                  </td>
                  <td>
                    <div>{item.contact_name ?? 'No name yet'}</div>
                    <div className="admin-mono">
                      {item.contact_email || item.contact_phone || 'No contact shared'}
                    </div>
                    {item.contact_email && item.contact_phone && (
                      <div className="admin-mono">{item.contact_phone}</div>
                    )}
                  </td>
                  <td>
                    <span className="admin-status-dot">{item.status}</span>
                  </td>
                  <td>
                    <input
                      className="admin-input"
                      onChange={(e) =>
                        setNoteEdits((prev) => ({
                          ...prev,
                          [item.id]: e.target.value,
                        }))
                      }
                      placeholder="Add resolution note…"
                      style={{ marginBottom: 8, width: '100%' }}
                      value={noteEdits[item.id] ?? item.resolution_note ?? ''}
                    />
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {item.status !== 'in_progress' && (
                        <button
                          className="admin-btn"
                          onClick={() =>
                            void updateStatus(item.id, 'in_progress')
                          }
                          type="button"
                        >
                          In Progress
                        </button>
                      )}
                      {item.status !== 'resolved' && (
                        <button
                          className="admin-btn primary"
                          onClick={() => void updateStatus(item.id, 'resolved')}
                          type="button"
                        >
                          Mark Resolved
                        </button>
                      )}
                    </div>
                  </td>
                  <td className="admin-mono">
                    {formatTimestamp(item.created_at)}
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

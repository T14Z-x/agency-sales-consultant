'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { AdminApiError, HandoffItem, adminFetch, formatTimestamp } from '../lib';

const REASON_LABELS: Record<string, string> = {
  human_requested: 'Human Requested',
  quote_requested: 'Quote / Retainer',
  discovery_required: 'Discovery Scoping',
  other: 'Other',
};

export default function AdminHandoffsPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [handoffs, setHandoffs] = useState<HandoffItem[]>([]);
  const [filterStatus, setFilterStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [noteEdits, setNoteEdits] = useState<Record<string, string>>({});

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string): boolean => {
      if (err instanceof AdminApiError && err.status === 401) {
        if (!redirectedRef.current) {
          redirectedRef.current = true;
          router.replace('/admin/login');
        }
        return true;
      }
      setError(err instanceof Error ? err.message : fallbackMessage);
      return false;
    },
    [router],
  );

  const loadHandoffs = useCallback(async () => {
    setLoading(true);
    setError(null);
    const qs = filterStatus ? `?status=${filterStatus}` : '';
    try {
      const items = await adminFetch<HandoffItem[]>(`/api/admin/handoffs${qs}`);
      setHandoffs(items);
    } catch (err) {
      handleApiError(err, 'Could not load handoffs');
    } finally {
      if (!redirectedRef.current) {
        setLoading(false);
      }
    }
  }, [filterStatus, handleApiError]);

  useEffect(() => {
    void loadHandoffs();
  }, [loadHandoffs]);

  async function updateStatus(
    handoffId: string,
    status: 'open' | 'in_progress' | 'resolved',
  ) {
    if (updatingId !== null) return;
    setUpdatingId(handoffId);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/handoffs/${handoffId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          resolution_note: noteEdits[handoffId] ?? undefined,
        }),
      });
      setNotice(
        status === 'resolved'
          ? 'Handoff marked resolved.'
          : 'Handoff marked in progress.',
      );
      await loadHandoffs();
    } catch (err) {
      handleApiError(err, 'Could not update handoff');
    } finally {
      if (!redirectedRef.current) {
        setUpdatingId(null);
      }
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
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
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
                      aria-label={`Resolution note for ${item.contact_name ?? item.conversation_id}`}
                      className="admin-input"
                      disabled={updatingId === item.id}
                      maxLength={2000}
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
                          disabled={updatingId === item.id}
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
                          disabled={updatingId === item.id}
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

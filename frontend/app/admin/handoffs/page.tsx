'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AdminApiError,
  HandoffItem,
  adminFetch,
  formatTimestamp,
} from '../lib';

const REASON_LABELS: Record<string, string> = {
  human_requested: 'Human Requested',
  quote_requested: 'Quote / Retainer',
  discovery_required: 'Discovery Scoping',
  other: 'Other',
};

function handoffStatusTone(status: string): BadgeTone {
  if (status === 'open') return 'warning';
  if (status === 'in_progress') return 'info';
  if (status === 'resolved') return 'success';
  return 'neutral';
}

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

  const openCount = handoffs.filter((item) => item.status === 'open').length;

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          <Badge dot tone={openCount > 0 ? 'warning' : 'success'}>
            {openCount} open follow-up{openCount === 1 ? '' : 's'}
          </Badge>
        }
        description="Prospect requests for a human, quotes/retainers, and CRM/ERP/AI discovery scoping."
        title="Human Handoff Queue"
      />

      <div className="admin-filter-card">
        <div className="admin-filters">
          <label className="sr-only" htmlFor="handoffs-status-filter">
            Filter by status
          </label>
          <select
            aria-label="Filter by status"
            className="admin-select"
            id="handoffs-status-filter"
            onChange={(e) => setFilterStatus(e.target.value)}
            value={filterStatus}
          >
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In progress</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>
      </div>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading handoffs…
          </p>
        ) : handoffs.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="When a prospect requests human follow-up or discovery scoping, it will appear here."
              title="No handoff requests yet."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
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
                  <tr
                    className={
                      item.status === 'open' ? 'admin-row-highlight' : undefined
                    }
                    key={item.id}
                  >
                    <td>
                      <Badge tone="info">
                        {REASON_LABELS[item.reason] ?? item.reason}
                      </Badge>
                      <div
                        className="admin-actions-row"
                        style={{ marginTop: 'var(--space-2)' }}
                      >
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
                        <div className="admin-field-hint">{item.notes}</div>
                      )}
                    </td>
                    <td>
                      <div>{item.contact_name ?? 'No name yet'}</div>
                      <div className="admin-mono">
                        {item.contact_email ||
                          item.contact_phone ||
                          'No contact shared'}
                      </div>
                      {item.contact_email && item.contact_phone && (
                        <div className="admin-mono">{item.contact_phone}</div>
                      )}
                    </td>
                    <td>
                      <Badge dot tone={handoffStatusTone(item.status)}>
                        {item.status}
                      </Badge>
                    </td>
                    <td>
                      <div className="admin-stack-sm">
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
                          value={
                            noteEdits[item.id] ?? item.resolution_note ?? ''
                          }
                        />
                        <div className="admin-actions-row">
                          {item.status !== 'in_progress' && (
                            <Button
                              disabled={updatingId === item.id}
                              onClick={() =>
                                void updateStatus(item.id, 'in_progress')
                              }
                              size="sm"
                              variant="secondary"
                            >
                              In Progress
                            </Button>
                          )}
                          {item.status !== 'resolved' && (
                            <Button
                              disabled={updatingId === item.id}
                              onClick={() =>
                                void updateStatus(item.id, 'resolved')
                              }
                              size="sm"
                              variant="primary"
                            >
                              Mark Resolved
                            </Button>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="admin-timestamp">
                      {formatTimestamp(item.created_at)}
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

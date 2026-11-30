'use client';

import { useEffect, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AdminApiError,
  AdminUser,
  PrivacyRequestItem,
  RetentionRunResponse,
  adminFetch,
} from '../lib';

function requestStatusTone(status: string): BadgeTone {
  if (status === 'open') return 'warning';
  if (status === 'completed') return 'success';
  if (status === 'rejected') return 'neutral';
  return 'info';
}

export default function AdminPrivacyPage() {
  const [requests, setRequests] = useState<PrivacyRequestItem[]>([]);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [retentionResult, setRetentionResult] =
    useState<RetentionRunResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pendingDeleteRequest, setPendingDeleteRequest] =
    useState<PrivacyRequestItem | null>(null);
  const [confirmRetentionOpen, setConfirmRetentionOpen] = useState(false);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [reqs, user] = await Promise.all([
        adminFetch<PrivacyRequestItem[]>('/api/admin/privacy-requests'),
        adminFetch<AdminUser>('/api/admin/auth/me'),
      ]);
      setRequests(reqs);
      setMe(user);
    } catch (err) {
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Failed to load privacy requests.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function executeRequestAction(
    id: string,
    status: 'completed' | 'rejected',
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<PrivacyRequestItem>(
        `/api/admin/privacy-requests/${id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status }),
        },
      );
      if (
        status === 'completed' &&
        (updated.cleanup_status === 'pending_retry' ||
          (updated.pending_file_deletions ?? 0) > 0)
      ) {
        const pendingCount = updated.pending_file_deletions ?? 0;
        setNotice(
          pendingCount > 0
            ? `Privacy request marked completed, but ${pendingCount} file deletion(s) remain pending retry.`
            : 'Privacy request marked completed, but some file deletions remain pending retry.',
        );
      } else {
        setNotice(`Privacy request marked ${status}.`);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function executeRetention(dryRun: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<RetentionRunResponse>(
        '/api/admin/retention/run',
        {
          method: 'POST',
          body: JSON.stringify({ dry_run: dryRun }),
        },
      );
      setRetentionResult(res);
      setNotice(
        dryRun
          ? 'Retention dry run completed (no records deleted).'
          : 'Retention cleanup executed.',
      );
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Retention run failed.',
      );
    } finally {
      setBusy(false);
    }
  }

  const isAdmin = me?.role === 'admin';

  return (
    <div className="admin-container">
      <PageHeader
        actions={
          isAdmin ? (
            <div className="admin-actions-row">
              <Button
                disabled={busy}
                onClick={() => void executeRetention(true)}
                variant="secondary"
              >
                Retention Dry Run
              </Button>
              <Button
                disabled={busy}
                onClick={() => setConfirmRetentionOpen(true)}
                variant="danger"
              >
                Execute Retention Cleanup
              </Button>
            </div>
          ) : undefined
        }
        description="Review visitor deletion requests and run idempotent data retention cleanup."
        title="Privacy Requests & Retention"
      />

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="info">{notice}</AlertBanner>}

      {retentionResult && (
        <section className="admin-card admin-danger-zone">
          <div className="admin-card-head">
            <div>
              <h2>
                Retention{' '}
                {retentionResult.dry_run
                  ? 'Dry-Run Preview'
                  : 'Execution Summary'}
              </h2>
              <p className="admin-card-sub">
                {retentionResult.dry_run
                  ? 'Simulated counts only — no records were modified.'
                  : 'Permanent cleanup results recorded in the audit log.'}
              </p>
            </div>
            <Badge tone={retentionResult.dry_run ? 'info' : 'warning'}>
              {retentionResult.dry_run ? 'Dry Run' : 'Executed'}
            </Badge>
          </div>
          <dl className="admin-dl">
            <div className="admin-dl-item">
              <dt>Unlinked uploads (&gt;24h)</dt>
              <dd>{retentionResult.orphan_uploads_deleted}</dd>
            </div>
            <div className="admin-dl-item">
              <dt>Expired visitor sessions (&gt;30d)</dt>
              <dd>{retentionResult.expired_visitor_sessions_deleted}</dd>
            </div>
            <div className="admin-dl-item">
              <dt>Expired admin sessions (&gt;30d)</dt>
              <dd>{retentionResult.expired_admin_sessions_deleted}</dd>
            </div>
            <div className="admin-dl-item">
              <dt>Inactive conversations (&gt;180d, no active lead/handoff)</dt>
              <dd>{retentionResult.inactive_conversations_deleted}</dd>
            </div>
            <div className="admin-dl-item">
              <dt>Pending file deletion retries</dt>
              <dd>{retentionResult.pending_storage_deletions}</dd>
            </div>
            {!retentionResult.dry_run && (
              <div className="admin-dl-item">
                <dt>Storage Cleanup</dt>
                <dd>
                  File deletion jobs: {retentionResult.storage_deletions_completed}{' '}
                  completed · {retentionResult.storage_deletions_failed} failed
                </dd>
              </div>
            )}
          </dl>
          {retentionResult.pending_storage_deletions > 0 && (
            <div style={{ marginTop: 'var(--space-4)' }}>
              <AlertBanner tone="warning">
                {retentionResult.pending_storage_deletions} file deletion job(s)
                remain pending retry.
              </AlertBanner>
            </div>
          )}
        </section>
      )}

      <section className="admin-table-wrap">
        <div className="admin-table-head">
          <h2>Visitor Privacy Requests</h2>
          <Badge tone="neutral">
            {requests.length} request{requests.length === 1 ? '' : 's'}
          </Badge>
        </div>
        {loading ? (
          <p className="admin-empty" role="status">
            Loading…
          </p>
        ) : requests.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Visitor deletion and privacy requests will appear here for administrator review."
              title="No privacy requests recorded."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Conversation</th>
                  <th>Contact</th>
                  <th>Created</th>
                  {isAdmin && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {requests.map((req) => (
                  <tr
                    className={
                      req.status === 'open' ? 'admin-row-highlight' : undefined
                    }
                    key={req.id}
                  >
                    <td>
                      <Badge tone="neutral">{req.request_type}</Badge>
                    </td>
                    <td>
                      <Badge dot tone={requestStatusTone(req.status)}>
                        {req.status}
                      </Badge>
                    </td>
                    <td>
                      <code className="admin-mono">
                        {req.conversation_id ?? 'deleted'}
                      </code>
                    </td>
                    <td>{req.contact_email ?? '—'}</td>
                    <td className="admin-timestamp">
                      {new Date(req.created_at).toLocaleString()}
                    </td>
                    {isAdmin && (
                      <td>
                        {req.status === 'open' ? (
                          <div className="admin-actions-row">
                            <Button
                              disabled={busy}
                              onClick={() => setPendingDeleteRequest(req)}
                              size="sm"
                              variant="danger"
                            >
                              Approve &amp; Delete
                            </Button>
                            <Button
                              disabled={busy}
                              onClick={() =>
                                void executeRequestAction(req.id, 'rejected')
                              }
                              size="sm"
                              variant="secondary"
                            >
                              Reject
                            </Button>
                          </div>
                        ) : (
                          <span className="admin-muted">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        busy={busy}
        cancelLabel="Cancel"
        confirmLabel="Approve & Delete"
        consequence="This permanently deletes the visitor conversation, messages, uploaded attachments, and associated lead record. This cannot be undone."
        description="Approve this deletion request and erase the associated visitor data?"
        onCancel={() => setPendingDeleteRequest(null)}
        onConfirm={() => {
          if (pendingDeleteRequest) {
            const req = pendingDeleteRequest;
            setPendingDeleteRequest(null);
            void executeRequestAction(req.id, 'completed');
          }
        }}
        open={pendingDeleteRequest !== null}
        title="Approve deletion request"
        tone="danger"
      />

      <ConfirmDialog
        busy={busy}
        cancelLabel="Cancel"
        confirmLabel="Execute Cleanup"
        consequence="Eligible orphan uploads, expired sessions, and inactive conversations will be permanently deleted. Run a Dry Run first if you want to preview counts."
        description="Execute data retention cleanup now?"
        onCancel={() => setConfirmRetentionOpen(false)}
        onConfirm={() => {
          setConfirmRetentionOpen(false);
          void executeRetention(false);
        }}
        open={confirmRetentionOpen}
        title="Execute retention cleanup"
        tone="danger"
      />
    </div>
  );
}

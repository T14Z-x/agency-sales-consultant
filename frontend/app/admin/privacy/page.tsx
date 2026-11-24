'use client';

import { useEffect, useState } from 'react';
import {
  AdminApiError,
  AdminUser,
  PrivacyRequestItem,
  RetentionRunResponse,
  adminFetch,
} from '../lib';

export default function AdminPrivacyPage() {
  const [requests, setRequests] = useState<PrivacyRequestItem[]>([]);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [retentionResult, setRetentionResult] =
    useState<RetentionRunResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
        err instanceof AdminApiError ? err.message : 'Failed to load privacy requests.',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleRequestAction(
    id: string,
    status: 'completed' | 'rejected',
  ) {
    if (
      status === 'completed' &&
      !window.confirm(
        'Approve deletion request? This will permanently delete the visitor conversation, messages, attachments, and associated lead.',
      )
    ) {
      return;
    }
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

  async function runRetention(dryRun: boolean) {
    if (
      !dryRun &&
      !window.confirm(
        'Execute retention cleanup? This will permanently delete eligible orphan uploads, expired sessions, and inactive conversations.',
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<RetentionRunResponse>('/api/admin/retention/run', {
        method: 'POST',
        body: JSON.stringify({ dry_run: dryRun }),
      });
      setRetentionResult(res);
      setNotice(
        dryRun
          ? 'Retention dry run completed (no records deleted).'
          : 'Retention cleanup executed.',
      );
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Retention run failed.');
    } finally {
      setBusy(false);
    }
  }

  const isAdmin = me?.role === 'admin';

  return (
    <div className="admin-page">
      <div className="admin-header">
        <div>
          <h1>Privacy Requests &amp; Retention</h1>
          <p className="admin-sub">
            Review visitor deletion requests and run idempotent data retention cleanup.
          </p>
        </div>
        {isAdmin && (
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              className="admin-btn"
              disabled={busy}
              onClick={() => void runRetention(true)}
              type="button"
            >
              Retention Dry Run
            </button>
            <button
              className="admin-btn danger"
              disabled={busy}
              onClick={() => void runRetention(false)}
              type="button"
            >
              Execute Retention Cleanup
            </button>
          </div>
        )}
      </div>

      {error && (
        <p className="admin-alert error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="admin-alert info" role="status">
          {notice}
        </p>
      )}

      {retentionResult && (
        <div className="admin-card">
          <h2>
            Retention {retentionResult.dry_run ? 'Dry-Run Preview' : 'Execution Summary'}
          </h2>
          <ul>
            <li>Unlinked uploads (&gt;24h): {retentionResult.orphan_uploads_deleted}</li>
            <li>Expired visitor sessions (&gt;30d): {retentionResult.expired_visitor_sessions_deleted}</li>
            <li>Expired admin sessions (&gt;30d): {retentionResult.expired_admin_sessions_deleted}</li>
            <li>Inactive conversations (&gt;180d, no active lead/handoff): {retentionResult.inactive_conversations_deleted}</li>
            <li>Pending file deletion retries: {retentionResult.pending_storage_deletions}</li>
            {!retentionResult.dry_run && (
              <li>
                File deletion jobs: {retentionResult.storage_deletions_completed} completed ·{' '}
                {retentionResult.storage_deletions_failed} failed
              </li>
            )}
          </ul>
          {retentionResult.pending_storage_deletions > 0 && (
            <p className="admin-alert info">
              {retentionResult.pending_storage_deletions} file deletion job(s) remain pending retry.
            </p>
          )}
        </div>
      )}

      <div className="admin-card">
        <h2>Visitor Privacy Requests</h2>
        {loading ? (
          <p>Loading…</p>
        ) : requests.length === 0 ? (
          <p className="admin-muted">No privacy requests recorded.</p>
        ) : (
          <div className="admin-table-wrap">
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
                  <tr key={req.id}>
                    <td>{req.request_type}</td>
                    <td>{req.status}</td>
                    <td><code>{req.conversation_id ?? 'deleted'}</code></td>
                    <td>{req.contact_email ?? '—'}</td>
                    <td>{new Date(req.created_at).toLocaleString()}</td>
                    {isAdmin && (
                      <td>
                        {req.status === 'open' ? (
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              className="admin-btn primary"
                              disabled={busy}
                              onClick={() =>
                                void handleRequestAction(req.id, 'completed')
                              }
                              type="button"
                            >
                              Approve &amp; Delete
                            </button>
                            <button
                              className="admin-btn"
                              disabled={busy}
                              onClick={() =>
                                void handleRequestAction(req.id, 'rejected')
                              }
                              type="button"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    )}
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

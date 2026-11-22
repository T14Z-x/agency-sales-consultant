'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  AdminApiError,
  AdminRole,
  AdminSessionRevokeResponse,
  AdminUser,
  AdminUserListItem,
  adminFetch,
  formatTimestamp,
} from '../lib';

export default function AdminUsersPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [me, setMe] = useState<AdminUser | null>(null);
  const [users, setUsers] = useState<AdminUserListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string): boolean => {
      if (err instanceof AdminApiError && err.status === 401) {
        if (!redirectedRef.current) {
          redirectedRef.current = true;
          router.replace('/admin/login');
        }
        return true;
      }
      setError(err instanceof AdminApiError ? err.message : fallbackMessage);
      return false;
    },
    [router],
  );

  // Create user form
  const [showCreate, setShowCreate] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<AdminRole>('operator');
  const [newTempPassword, setNewTempPassword] = useState('');
  const [confirmNewTempPassword, setConfirmNewTempPassword] = useState('');

  // Edit user panel
  const [editingUser, setEditingUser] = useState<AdminUserListItem | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<AdminRole>('operator');

  // Reset password panel
  const [resetUser, setResetUser] = useState<AdminUserListItem | null>(null);
  const [resetTempPassword, setResetTempPassword] = useState('');
  const [confirmResetTempPassword, setConfirmResetTempPassword] = useState('');

  const loadAll = useCallback(async (options?: { preserveError?: boolean }) => {
    setLoading(true);
    if (!options?.preserveError) {
      setError(null);
    }
    try {
      const currentUser = await adminFetch<AdminUser>('/api/admin/auth/me');
      setMe(currentUser);
      if (currentUser.role !== 'admin') {
        setUsers([]);
        return;
      }
      const list = await adminFetch<AdminUserListItem[]>('/api/admin/users');
      setUsers(list);
    } catch (err) {
      handleApiError(err, 'Failed to load admin users.');
    } finally {
      if (!redirectedRef.current) {
        setLoading(false);
      }
    }
  }, [handleApiError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);

    if (newTempPassword.length < 10) {
      setError('Temporary password must be at least 10 characters.');
      return;
    }
    if (newTempPassword !== confirmNewTempPassword) {
      setError('Temporary password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const created = await adminFetch<AdminUserListItem>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          email: newEmail.trim(),
          full_name: newFullName.trim(),
          role: newRole,
          temporary_password: newTempPassword,
        }),
      });
      setNewEmail('');
      setNewFullName('');
      setNewRole('operator');
      setNewTempPassword('');
      setConfirmNewTempPassword('');
      setShowCreate(false);
      setNotice(
        `Created ${created.role} account for ${created.email}. No email invitation was sent—share the temporary password securely out-of-band. They will be required to change it on first login.`,
      );
      await loadAll();
    } catch (err) {
      handleApiError(err, 'Failed to create user.');
    } finally {
      if (!redirectedRef.current) {
        setBusy(false);
      }
    }
  }

  function openEdit(target: AdminUserListItem) {
    setResetUser(null);
    setResetTempPassword('');
    setConfirmResetTempPassword('');
    setEditingUser(target);
    setEditFullName(target.full_name);
    setEditRole(target.role);
    setError(null);
    setNotice(null);
  }

  async function handleSaveEdit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingUser || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<AdminUserListItem>(
        `/api/admin/users/${encodeURIComponent(editingUser.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: editFullName.trim(),
            role: editRole,
          }),
        },
      );
      setEditingUser(null);
      setNotice(
        `Updated ${updated.email} (${updated.role}). Any active sessions were revoked if the role changed.`,
      );
      await loadAll();
    } catch (err) {
      if (!handleApiError(err, 'Failed to update user.')) {
        await loadAll({ preserveError: true });
      }
    } finally {
      if (!redirectedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleToggleActive(target: AdminUserListItem) {
    if (busy) return;
    const nextActive = !target.is_active;
    if (
      !nextActive &&
      !window.confirm(
        `Deactivate ${target.email}? This will immediately revoke all active sessions for this user.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<AdminUserListItem>(
        `/api/admin/users/${encodeURIComponent(target.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ is_active: nextActive }),
        },
      );
      setNotice(
        updated.is_active
          ? `Reactivated ${updated.email}.`
          : `Deactivated ${updated.email} and revoked active sessions.`,
      );
      await loadAll();
    } catch (err) {
      if (!handleApiError(err, 'Failed to update user status.')) {
        await loadAll({ preserveError: true });
      }
    } finally {
      if (!redirectedRef.current) {
        setBusy(false);
      }
    }
  }

  function openResetPassword(target: AdminUserListItem) {
    if (target.id === me?.id) return;
    setEditingUser(null);
    setResetUser(target);
    setResetTempPassword('');
    setConfirmResetTempPassword('');
    setError(null);
    setNotice(null);
  }

  async function handleResetPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!resetUser || busy) return;
    setError(null);
    setNotice(null);
    if (resetTempPassword.length < 10) {
      setError('Temporary password must be at least 10 characters.');
      return;
    }
    if (resetTempPassword !== confirmResetTempPassword) {
      setError('Temporary password and confirmation do not match.');
      return;
    }
    if (
      !window.confirm(
        `Reset password for ${resetUser.email}? This will revoke all active sessions and require a password change on next login.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const updated = await adminFetch<AdminUserListItem>(
        `/api/admin/users/${encodeURIComponent(resetUser.id)}/reset-password`,
        {
          method: 'POST',
          body: JSON.stringify({ temporary_password: resetTempPassword }),
        },
      );
      setResetTempPassword('');
      setConfirmResetTempPassword('');
      setResetUser(null);
      setNotice(
        `Temporary password set for ${updated.email} and active sessions revoked. Share the temporary password securely out-of-band.`,
      );
      await loadAll();
    } catch (err) {
      handleApiError(err, 'Failed to reset password.');
    } finally {
      if (!redirectedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleRevokeSessions(target: AdminUserListItem) {
    if (busy || target.id === me?.id) return;
    if (
      !window.confirm(
        `Revoke all active sessions for ${target.email}? They will need to sign in again.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminFetch<AdminSessionRevokeResponse>(
        `/api/admin/users/${encodeURIComponent(target.id)}/revoke-sessions`,
        { method: 'POST' },
      );
      setNotice(
        `Revoked ${res.revoked_sessions} active session(s) for ${target.email}.`,
      );
      await loadAll();
    } catch (err) {
      handleApiError(err, 'Failed to revoke sessions.');
    } finally {
      if (!redirectedRef.current) {
        setBusy(false);
      }
    }
  }

  if (loading) {
    return (
      <div className="admin-container">
        <div className="admin-card">
          <p className="admin-empty">Loading user accounts…</p>
        </div>
      </div>
    );
  }

  if (me && me.role !== 'admin') {
    return (
      <div className="admin-container">
        <div className="admin-banner error" role="alert">
          <div>
            <strong>Admin Access Required:</strong> Only administrators can view or manage console user accounts.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Admin User Management</h1>
          <p>
            Provision Admin and Operator accounts, manage roles and active status, reset temporary passwords, and revoke sessions.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="admin-btn"
            disabled={busy}
            onClick={() => void loadAll()}
            type="button"
          >
            Refresh
          </button>
          <button
            className="admin-btn primary"
            disabled={busy}
            onClick={() => {
              setShowCreate((prev) => !prev);
              setError(null);
              setNotice(null);
            }}
            type="button"
          >
            {showCreate ? 'Close Form' : '+ New User'}
          </button>
        </div>
      </header>

      {error && (
        <div className="admin-banner error" role="alert">
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {showCreate && (
        <section className="admin-card">
          <div className="admin-card-head">
            <div>
              <h2>Create Admin or Operator Account</h2>
              <p className="admin-muted" style={{ marginTop: 4 }}>
                Assign a temporary password (minimum 10 characters). No email invitation is sent—share the temporary password securely out-of-band. The user will be required to change it on their next login.
              </p>
            </div>
          </div>
          <form className="admin-form-grid" onSubmit={(e) => void handleCreateUser(e)}>
            <div className="admin-field">
              <label htmlFor="create-user-email">Email</label>
              <input
                className="admin-input"
                disabled={busy}
                id="create-user-email"
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="teammate@agency.com"
                required
                type="email"
                value={newEmail}
              />
            </div>

            <div className="admin-field">
              <label htmlFor="create-user-name">Full Name</label>
              <input
                className="admin-input"
                disabled={busy}
                id="create-user-name"
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Full Name"
                required
                value={newFullName}
              />
            </div>

            <div className="admin-field">
              <label htmlFor="create-user-role">Role</label>
              <select
                className="admin-select"
                disabled={busy}
                id="create-user-role"
                onChange={(e) => setNewRole(e.target.value as AdminRole)}
                value={newRole}
              >
                <option value="operator">Operator (Sales &amp; Handoffs)</option>
                <option value="admin">Admin (Full Control)</option>
              </select>
            </div>

            <div className="admin-field">
              <label htmlFor="create-user-temp-pw">Temporary Password</label>
              <input
                autoComplete="new-password"
                className="admin-input"
                disabled={busy}
                id="create-user-temp-pw"
                minLength={10}
                onChange={(e) => setNewTempPassword(e.target.value)}
                placeholder="Minimum 10 characters"
                required
                type="password"
                value={newTempPassword}
              />
            </div>

            <div className="admin-field">
              <label htmlFor="create-user-confirm-pw">Confirm Temporary Password</label>
              <input
                autoComplete="new-password"
                className="admin-input"
                disabled={busy}
                id="create-user-confirm-pw"
                minLength={10}
                onChange={(e) => setConfirmNewTempPassword(e.target.value)}
                placeholder="Repeat temporary password"
                required
                type="password"
                value={confirmNewTempPassword}
              />
            </div>

            <div className="admin-form-actions">
              <span className="admin-muted">
                Temporary passwords are never stored in browser storage or logged.
              </span>
              <button className="admin-btn primary" disabled={busy} type="submit">
                {busy ? 'Creating…' : 'Create Account'}
              </button>
            </div>
          </form>
        </section>
      )}

      {editingUser && (
        <section className="admin-card">
          <div className="admin-card-head">
            <h2>Edit Account: {editingUser.email}</h2>
            <button
              className="admin-btn"
              disabled={busy}
              onClick={() => setEditingUser(null)}
              type="button"
            >
              Cancel
            </button>
          </div>
          <form className="admin-form-grid" onSubmit={(e) => void handleSaveEdit(e)}>
            <div className="admin-field">
              <label htmlFor="edit-user-name">Full Name</label>
              <input
                className="admin-input"
                disabled={busy}
                id="edit-user-name"
                onChange={(e) => setEditFullName(e.target.value)}
                required
                value={editFullName}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="edit-user-role">Role</label>
              <select
                className="admin-select"
                disabled={busy || editingUser.id === me?.id}
                id="edit-user-role"
                onChange={(e) => setEditRole(e.target.value as AdminRole)}
                value={editRole}
              >
                <option value="operator">Operator</option>
                <option value="admin">Admin</option>
              </select>
              {editingUser.id === me?.id && (
                <span className="admin-field-hint">
                  You cannot demote your own admin role.
                </span>
              )}
            </div>
            <div className="admin-form-actions">
              <span className="admin-muted">
                Changing a user&apos;s role revokes their active sessions immediately.
              </span>
              <button className="admin-btn primary" disabled={busy} type="submit">
                {busy ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </form>
        </section>
      )}

      {resetUser && (
        <section className="admin-card">
          <div className="admin-card-head">
            <div>
              <h2>Reset Password: {resetUser.email}</h2>
              <p className="admin-muted" style={{ marginTop: 4 }}>
                Sets a temporary password (min 10 characters), revokes all active sessions, and forces a password change on next login. Share securely out-of-band.
              </p>
            </div>
            <button
              className="admin-btn"
              disabled={busy}
              onClick={() => {
                setResetUser(null);
                setResetTempPassword('');
                setConfirmResetTempPassword('');
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
          <form className="admin-form-grid" onSubmit={(e) => void handleResetPassword(e)}>
            <div className="admin-field">
              <label htmlFor="reset-temp-pw">New Temporary Password</label>
              <input
                autoComplete="new-password"
                className="admin-input"
                disabled={busy}
                id="reset-temp-pw"
                minLength={10}
                onChange={(e) => setResetTempPassword(e.target.value)}
                required
                type="password"
                value={resetTempPassword}
              />
            </div>
            <div className="admin-field">
              <label htmlFor="reset-confirm-pw">Confirm Temporary Password</label>
              <input
                autoComplete="new-password"
                className="admin-input"
                disabled={busy}
                id="reset-confirm-pw"
                minLength={10}
                onChange={(e) => setConfirmResetTempPassword(e.target.value)}
                required
                type="password"
                value={confirmResetTempPassword}
              />
            </div>
            <div className="admin-form-actions">
              <span className="admin-muted">
                Existing passwords are never displayed.
              </span>
              <button className="admin-btn danger" disabled={busy} type="submit">
                {busy ? 'Resetting…' : 'Set Temporary Password'}
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="admin-card">
        <div className="admin-card-head">
          <h2>Console Accounts</h2>
          <span className="admin-pill-tag">{users.length} users</span>
        </div>
        {users.length === 0 ? (
          <p className="admin-empty">No user accounts found.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th className="admin-num">Sessions</th>
                  <th>Created &amp; Last Login</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === me?.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <strong>{u.full_name}</strong>
                        {isSelf && (
                          <span className="admin-badge accent" style={{ marginLeft: 8 }}>
                            You
                          </span>
                        )}
                        <div className="admin-muted" style={{ fontSize: '0.8rem' }}>
                          {u.email}
                        </div>
                      </td>
                      <td>
                        <span
                          className={`admin-badge ${
                            u.role === 'admin' ? 'accent' : ''
                          }`}
                        >
                          {u.role}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <span
                            className={`admin-badge ${
                              u.is_active ? 'success' : 'danger'
                            }`}
                          >
                            {u.is_active ? 'Active' : 'Inactive'}
                          </span>
                          {u.must_change_password && (
                            <span className="admin-badge warning">
                              Temp Password
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="admin-num">{u.active_session_count}</td>
                      <td>
                        <div style={{ fontSize: '0.8rem' }}>
                          Created: {formatTimestamp(u.created_at)}
                        </div>
                        <div className="admin-muted" style={{ fontSize: '0.76rem' }}>
                          Last login:{' '}
                          {u.last_login_at ? formatTimestamp(u.last_login_at) : 'Never'}
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            className="admin-btn"
                            disabled={busy}
                            onClick={() => openEdit(u)}
                            type="button"
                          >
                            Edit
                          </button>
                          <button
                            className="admin-btn"
                            disabled={busy || isSelf}
                            onClick={() => openResetPassword(u)}
                            title={
                              isSelf
                                ? 'You cannot reset your own temporary password from this page.'
                                : undefined
                            }
                            type="button"
                          >
                            Reset Password
                          </button>
                          <button
                            className="admin-btn"
                            disabled={busy || isSelf || u.active_session_count === 0}
                            onClick={() => void handleRevokeSessions(u)}
                            title={
                              isSelf
                                ? 'You cannot revoke your own active session from this page.'
                                : undefined
                            }
                            type="button"
                          >
                            Revoke Sessions
                          </button>
                          <button
                            className={`admin-btn ${u.is_active ? 'danger' : 'primary'}`}
                            disabled={busy || (isSelf && u.is_active)}
                            onClick={() => void handleToggleActive(u)}
                            title={
                              isSelf && u.is_active
                                ? 'You cannot deactivate your own account.'
                                : undefined
                            }
                            type="button"
                          >
                            {u.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                        {isSelf && (
                          <div className="admin-muted" style={{ fontSize: '0.74rem', marginTop: 6 }}>
                            Self password reset, session revocation, and deactivation are disabled here.
                          </div>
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
    </div>
  );
}

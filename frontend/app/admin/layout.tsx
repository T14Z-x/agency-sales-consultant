'use client';

import './admin.css';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { FormEvent, ReactNode, useEffect, useState } from 'react';

import { AlertBanner, Badge, Button } from '@/components/ui';
import { AdminApiError, AdminUser, adminFetch } from './lib';

function NavIcon({ name }: { name: string }) {
  const icons: Record<string, ReactNode> = {
    grid: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="1.8" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="1.8" />
      </>
    ),
    chat: (
      <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z" />
    ),
    leads: (
      <>
        <rect x="3.5" y="7" width="17" height="12.5" rx="2" />
        <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7" />
        <path d="M3.5 12h17" />
      </>
    ),
    shield: (
      <path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z" />
    ),
    audit: (
      <>
        <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L14 3.5Z" />
        <path d="M14 3.5v5h5M9 13h6M9 16.5h4" />
      </>
    ),
    users: (
      <>
        <circle cx="9.5" cy="8.5" r="3" />
        <path d="M3.5 19a6 6 0 0 1 12 0M16.5 6.5a2.5 2.5 0 0 1 0 5M18 14.5a4.5 4.5 0 0 1 3 4.5" />
      </>
    ),
    layers: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
      </>
    ),
    usage: (
      <>
        <path d="M4.5 19.5h15" />
        <path d="M7.5 16v-4.5M12 16V7.5M16.5 16v-7" />
      </>
    ),
    prompts: (
      <>
        <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="10" cy="12" r="2" />
        <circle cx="18" cy="17" r="2" />
      </>
    ),
    spark: (
      <path d="m12 3 1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6L12 3Z" />
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5Z" />
        <path d="M4 5.5v16" />
      </>
    ),
    inbox: (
      <>
        <path d="M4 13V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7" />
        <path d="M4 13h4.5l1.5 2.5h4L15.5 13H20v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5Z" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </>
    ),
    menu: (
      <path d="M4 7h16M4 12h16M4 17h16" />
    ),
    close: (
      <path d="M6 6l12 12M18 6L6 18" />
    ),
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
      </>
    ),
    moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
    logout: (
      <>
        <path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4H9" />
        <path d="m15 16 4-4-4-4M19 12H9" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={17}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.75}
      viewBox="0 0 24 24"
      width={17}
    >
      {icons[name]}
    </svg>
  );
}

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === '/admin/login';

  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(!isLoginPage);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [quickSearch, setQuickSearch] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Mandatory temporary password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  useEffect(() => {
    const applied = document.documentElement.getAttribute('data-theme');
    setTheme(applied === 'dark' ? 'dark' : 'light');
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sidebarOpen) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (isLoginPage) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    adminFetch<AdminUser>('/api/admin/auth/me')
      .then((me) => {
        if (!cancelled) {
          setUser(me);
          setChecking(false);
        }
      })
      .catch((error) => {
        if (cancelled) {
          return;
        }
        setUser(null);
        setChecking(false);
        if (error instanceof AdminApiError && error.status === 401) {
          router.replace('/admin/login');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isLoginPage, pathname, router]);

  function applyTheme(next: 'light' | 'dark') {
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      // Ignore storage errors in private mode.
    }
  }

  async function handleLogout() {
    try {
      await adminFetch('/api/admin/auth/logout', { method: 'POST' });
    } catch {
      // Proceed to login screen.
    }
    setUser(null);
    router.replace('/admin/login');
  }

  function handleQuickSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = quickSearch.trim();
    router.push(
      query
        ? `/admin/conversations?q=${encodeURIComponent(query)}`
        : '/admin/conversations',
    );
  }

  async function handleMandatoryPasswordChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changingPassword) return;
    setPasswordError(null);
    if (newPassword.length < 10) {
      setPasswordError('New password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    setChangingPassword(true);
    try {
      const updated = await adminFetch<AdminUser>('/api/admin/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setUser(updated);
    } catch (err) {
      setPasswordError(
        err instanceof AdminApiError
          ? err.message
          : 'Could not update password. Please try again.',
      );
    } finally {
      setChangingPassword(false);
    }
  }

  if (isLoginPage) {
    return <div className="admin-theme">{children}</div>;
  }

  if (checking || !user) {
    return (
      <div className="admin-theme admin-login-page">
        <p className="admin-empty">Checking admin session…</p>
      </div>
    );
  }

  if (user.must_change_password) {
    return (
      <div className="admin-theme admin-login-page">
        <form
          className="admin-login-card"
          onSubmit={(e) => void handleMandatoryPasswordChange(e)}
        >
          <div className="admin-brand admin-brand-compact">
            <span aria-hidden="true" className="admin-brand-mark">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt=""
                className="admin-avatar-img"
                src="/images/admin-avatar.jpg"
              />
            </span>
            <span className="admin-brand-text">
              <strong>Password Change Required</strong>
              <small>{user.email}</small>
            </span>
          </div>

          <p className="admin-muted">
            Your account is using a temporary password. Choose a permanent password (minimum 10 characters) before accessing the Sales Console.
          </p>

          {passwordError && (
            <AlertBanner tone="error">{passwordError}</AlertBanner>
          )}

          <div className="admin-field">
            <label htmlFor="mandatory-current-pw">Current Temporary Password</label>
            <input
              autoComplete="current-password"
              className="admin-input"
              disabled={changingPassword}
              id="mandatory-current-pw"
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              type="password"
              value={currentPassword}
            />
          </div>

          <div className="admin-field">
            <label htmlFor="mandatory-new-pw">New Password</label>
            <input
              autoComplete="new-password"
              className="admin-input"
              disabled={changingPassword}
              id="mandatory-new-pw"
              minLength={10}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              type="password"
              value={newPassword}
            />
          </div>

          <div className="admin-field">
            <label htmlFor="mandatory-confirm-pw">Confirm New Password</label>
            <input
              autoComplete="new-password"
              className="admin-input"
              disabled={changingPassword}
              id="mandatory-confirm-pw"
              minLength={10}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              required
              type="password"
              value={confirmNewPassword}
            />
          </div>

          <div className="admin-login-actions">
            <Button
              disabled={changingPassword}
              onClick={() => void handleLogout()}
              variant="secondary"
            >
              Sign out
            </Button>
            <Button
              loading={changingPassword}
              type="submit"
              variant="primary"
            >
              {changingPassword ? 'Updating…' : 'Update Password'}
            </Button>
          </div>
        </form>
      </div>
    );
  }

  const initials = user.full_name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="admin-theme admin-shell">
      {sidebarOpen && (
        <button
          aria-label="Close navigation"
          className="admin-scrim"
          onClick={() => setSidebarOpen(false)}
          type="button"
        />
      )}

      <aside
        className={`admin-sidebar${sidebarOpen ? ' is-open' : ''}`}
        id="admin-sidebar"
      >
        <div className="admin-sidebar-head">
          <Link className="admin-brand" href="/admin">
            <span aria-hidden="true" className="admin-brand-mark">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt=""
                className="admin-avatar-img"
                src="/images/admin-avatar.jpg"
              />
            </span>
            <span className="admin-brand-text">
              <strong>Sales Console</strong>
              <small>Agency Admin</small>
            </span>
          </Link>
          <button
            aria-label="Close navigation"
            className="admin-drawer-close"
            onClick={() => setSidebarOpen(false)}
            type="button"
          >
            <NavIcon name="close" />
          </button>
        </div>

        <nav aria-label="Admin navigation" className="admin-nav">
          <div className="admin-nav-section">Sales Operations</div>
          <Link
            aria-current={pathname === '/admin' ? 'page' : undefined}
            className={`admin-nav-link${pathname === '/admin' ? ' active' : ''}`}
            href="/admin"
          >
            <NavIcon name="grid" />
            <span>Dashboard</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/conversations') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/conversations') ? ' active' : ''
            }`}
            href="/admin/conversations"
          >
            <NavIcon name="chat" />
            <span>Conversations</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/leads') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/leads') ? ' active' : ''
            }`}
            href="/admin/leads"
          >
            <NavIcon name="leads" />
            <span>Leads &amp; Profiles</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/handoffs') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/handoffs') ? ' active' : ''
            }`}
            href="/admin/handoffs"
          >
            <NavIcon name="inbox" />
            <span>Handoffs</span>
          </Link>

          <div className="admin-nav-section">Catalog &amp; AI</div>
          <Link
            aria-current={
              pathname.startsWith('/admin/services') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/services') ? ' active' : ''
            }`}
            href="/admin/services"
          >
            <NavIcon name="layers" />
            <span>Services</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/knowledge') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/knowledge') ? ' active' : ''
            }`}
            href="/admin/knowledge"
          >
            <NavIcon name="book" />
            <span>Knowledge Base</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/prompts') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/prompts') ? ' active' : ''
            }`}
            href="/admin/prompts"
          >
            <NavIcon name="prompts" />
            <span>Prompts &amp; Tone</span>
          </Link>
          <Link
            aria-current={
              pathname.startsWith('/admin/usage') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/usage') ? ' active' : ''
            }`}
            href="/admin/usage"
          >
            <NavIcon name="usage" />
            <span>AI Usage</span>
          </Link>

          <div className="admin-nav-section">Governance</div>
          <Link
            aria-current={
              pathname.startsWith('/admin/privacy') ? 'page' : undefined
            }
            className={`admin-nav-link${
              pathname.startsWith('/admin/privacy') ? ' active' : ''
            }`}
            href="/admin/privacy"
          >
            <NavIcon name="shield" />
            <span>Privacy &amp; Retention</span>
          </Link>
          {user.role === 'admin' && (
            <Link
              aria-current={
                pathname.startsWith('/admin/audit') ? 'page' : undefined
              }
              className={`admin-nav-link${
                pathname.startsWith('/admin/audit') ? ' active' : ''
              }`}
              href="/admin/audit"
            >
              <NavIcon name="audit" />
              <span>Audit Log</span>
            </Link>
          )}
          {user.role === 'admin' && (
            <Link
              aria-current={
                pathname.startsWith('/admin/users') ? 'page' : undefined
              }
              className={`admin-nav-link${
                pathname.startsWith('/admin/users') ? ' active' : ''
              }`}
              href="/admin/users"
            >
              <NavIcon name="users" />
              <span>Users</span>
            </Link>
          )}
        </nav>

        <div className="admin-sidebar-footer">
          <div className="admin-user-row">
            <span aria-hidden="true" className="admin-avatar">
              {user.role === 'admin' ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  alt=""
                  className="admin-avatar-img"
                  src="/images/admin-avatar.jpg"
                />
              ) : (
                initials
              )}
            </span>
            <div className="admin-user-meta">
              <strong>{user.full_name}</strong>
              <small>{user.email}</small>
            </div>
            <Badge tone={user.role === 'admin' ? 'info' : 'neutral'}>
              {user.role}
            </Badge>
          </div>
          <button
            className="admin-btn admin-signout-btn"
            onClick={() => void handleLogout()}
            type="button"
          >
            <NavIcon name="logout" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="admin-content-col">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <button
              aria-controls="admin-sidebar"
              aria-expanded={sidebarOpen}
              aria-label="Open navigation"
              className="admin-menu-btn"
              onClick={() => setSidebarOpen((open) => !open)}
              type="button"
            >
              <NavIcon name="menu" />
            </button>

            <form className="admin-search-bar" onSubmit={handleQuickSearch}>
              <NavIcon name="search" />
              <input
                aria-label="Search conversations"
                onChange={(event) => setQuickSearch(event.target.value)}
                placeholder="Search conversations…"
                value={quickSearch}
              />
              <button className="admin-search-submit" type="submit">
                Search
              </button>
            </form>
          </div>

          <div className="admin-topbar-right">
            <div
              aria-label="Color theme"
              className="admin-theme-pill"
              role="group"
            >
              <button
                aria-label="Light mode"
                aria-pressed={theme === 'light'}
                className={theme === 'light' ? 'is-active' : ''}
                onClick={() => applyTheme('light')}
                title="Light mode"
                type="button"
              >
                <NavIcon name="sun" />
              </button>
              <button
                aria-label="Dark mode"
                aria-pressed={theme === 'dark'}
                className={theme === 'dark' ? 'is-active' : ''}
                onClick={() => applyTheme('dark')}
                title="Dark mode"
                type="button"
              >
                <NavIcon name="moon" />
              </button>
            </div>

            <Link className="admin-cta-btn" href="/">
              <NavIcon name="spark" />
              <span>AI Consultant</span>
            </Link>
          </div>
        </header>

        <main className="admin-main">{children}</main>
      </div>
    </div>
  );
}

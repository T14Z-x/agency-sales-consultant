'use client';

import './admin.css';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ReactNode, useEffect, useState } from 'react';

import { AdminApiError, AdminUser, adminFetch } from './lib';

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const isLoginPage = pathname === '/admin/login';

  const [user, setUser] = useState<AdminUser | null>(null);
  const [checking, setChecking] = useState(!isLoginPage);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const applied = document.documentElement.getAttribute('data-theme');
    setTheme(applied === 'dark' ? 'dark' : 'light');
  }, []);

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

  function toggleTheme() {
    const next = theme === 'dark' ? 'light' : 'dark';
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
      // Clear local navigation regardless.
    }
    setUser(null);
    router.replace('/admin/login');
  }

  if (isLoginPage) {
    return <>{children}</>;
  }

  if (checking || !user) {
    return (
      <div className="admin-login-page">
        <p className="admin-empty">Checking admin session…</p>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <Link className="admin-brand" href="/admin">
          <span aria-hidden="true" className="brand-mark">
            A
          </span>
          <span className="brand-text">
            <strong>Admin Console</strong>
            <small>AI Sales Consultant</small>
          </span>
        </Link>

        <nav aria-label="Admin navigation" className="admin-nav">
          <Link
            className={`admin-nav-link${pathname === '/admin' ? ' active' : ''}`}
            href="/admin"
          >
            <span>Overview</span>
          </Link>
          <Link
            className={`admin-nav-link${
              pathname.startsWith('/admin/conversations') ? ' active' : ''
            }`}
            href="/admin/conversations"
          >
            <span>Conversations &amp; Images</span>
          </Link>
          {user.role === 'admin' && (
            <Link
              className={`admin-nav-link${
                pathname.startsWith('/admin/audit') ? ' active' : ''
              }`}
              href="/admin/audit"
            >
              <span>Audit Log</span>
            </Link>
          )}
          <Link className="admin-nav-link" href="/">
            <span>← Back to Chat</span>
          </Link>
        </nav>

        <div className="admin-sidebar-footer">
          <div className="admin-user-card">
            <strong>{user.full_name}</strong>
            <small>
              {user.email} · {user.role}
            </small>
          </div>
          <div className="admin-footer-actions">
            <button
              className="admin-btn"
              onClick={toggleTheme}
              type="button"
            >
              {theme === 'dark' ? 'Light' : 'Dark'}
            </button>
            <button
              className="admin-btn"
              onClick={() => void handleLogout()}
              type="button"
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className="admin-main">{children}</main>
    </div>
  );
}

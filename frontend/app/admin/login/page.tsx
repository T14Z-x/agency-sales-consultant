'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';

import { AlertBanner, Button } from '../../../components/ui';
import { AdminUser, adminFetch } from '../lib';

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!email.trim() || !password) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await adminFetch<AdminUser>('/api/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password }),
      });
      router.replace('/admin');
    } catch (loginError) {
      setError(
        loginError instanceof Error
          ? loginError.message
          : 'Could not sign in. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="admin-login-shell">
      <section aria-labelledby="admin-login-title" className="admin-login-card">
        <header className="admin-login-header">
          <span aria-hidden="true" className="admin-login-mark">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              className="admin-avatar-img"
              src="/images/admin-avatar.jpg"
            />
          </span>
          <div className="admin-login-heading">
            <h1 id="admin-login-title">Sales Console</h1>
            <p>Sign in to manage conversations</p>
          </div>
        </header>

        {error && <AlertBanner tone="error">{error}</AlertBanner>}

        <form className="admin-login-form" onSubmit={handleSubmit}>
          <div className="admin-field admin-login-field">
            <label htmlFor="admin-email">Email</label>
            <input
              autoComplete="email"
              className="admin-input admin-login-input"
              disabled={submitting}
              id="admin-email"
              onChange={(event) => setEmail(event.target.value)}
              placeholder="admin@agency.local"
              required
              type="email"
              value={email}
            />
          </div>

          <div className="admin-field admin-login-field">
            <label htmlFor="admin-password">Password</label>
            <input
              autoComplete="current-password"
              className="admin-input admin-login-input"
              disabled={submitting}
              id="admin-password"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
              required
              type="password"
              value={password}
            />
          </div>

          <Button
            className="admin-login-submit"
            loading={submitting}
            type="submit"
            variant="primary"
          >
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <footer className="admin-login-footer">
          <Link className="admin-login-back" href="/">
            <span aria-hidden="true">←</span>
            <span>Return to visitor chat</span>
          </Link>
        </footer>
      </section>
    </main>
  );
}

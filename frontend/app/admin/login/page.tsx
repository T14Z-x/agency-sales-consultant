'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useState } from 'react';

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
    <main className="admin-login-page">
      <form className="admin-login-card" onSubmit={handleSubmit}>
        <div className="admin-brand" style={{ paddingBottom: 4 }}>
          <span aria-hidden="true" className="admin-brand-mark">
            S
          </span>
          <span className="admin-brand-text">
            <strong>Sales Console</strong>
            <small>Sign in to manage conversations</small>
          </span>
        </div>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <div className="admin-field">
          <label htmlFor="admin-email">Email</label>
          <input
            autoComplete="email"
            className="admin-input"
            id="admin-email"
            onChange={(event) => setEmail(event.target.value)}
            placeholder="admin@agency.local"
            required
            type="email"
            value={email}
          />
        </div>

        <div className="admin-field">
          <label htmlFor="admin-password">Password</label>
          <input
            autoComplete="current-password"
            className="admin-input"
            id="admin-password"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </div>

        <button
          className="admin-btn primary"
          disabled={submitting}
          type="submit"
        >
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>

        <Link className="admin-link" href="/">
          ← Return to visitor chat
        </Link>
      </form>
    </main>
  );
}

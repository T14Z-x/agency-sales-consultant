'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AdminApiError,
  AdminConversationList,
  adminFetch,
  formatTimestamp,
} from '../lib';

export default function AdminConversationsPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [search, setSearch] = useState(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('q') ?? ''
      : '',
  );
  const searchRef = useRef(search);
  searchRef.current = search;

  const [language, setLanguage] = useState('');
  const [onlyWithImages, setOnlyWithImages] = useState(false);
  const [data, setData] = useState<AdminConversationList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadConversations = useCallback(
    async (queryText: string, lang: string, withImages: boolean) => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (queryText.trim()) {
        params.set('q', queryText.trim());
      }
      if (lang) {
        params.set('preferred_language', lang);
      }
      if (withImages) {
        params.set('has_attachments', 'true');
      }
      const query = params.toString();
      try {
        const result = await adminFetch<AdminConversationList>(
          `/api/admin/conversations${query ? `?${query}` : ''}`,
        );
        setData(result);
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          if (!redirectedRef.current) {
            redirectedRef.current = true;
            router.replace('/admin/login');
          }
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Could not load conversations',
        );
      } finally {
        if (!redirectedRef.current) {
          setLoading(false);
        }
      }
    },
    [router],
  );

  useEffect(() => {
    void loadConversations(searchRef.current, language, onlyWithImages);
  }, [language, onlyWithImages, loadConversations]);

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    void loadConversations(search, language, onlyWithImages);
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Conversations &amp; Images</h1>
          <p>
            Inspect prospect chats, uploaded designs, and AI visual summaries.
          </p>
        </div>
      </header>

      <form className="admin-filters" onSubmit={handleSearchSubmit}>
        <input
          aria-label="Search by title or conversation ID"
          className="admin-input"
          maxLength={100}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by title or conversation ID…"
          value={search}
        />
        <select
          aria-label="Filter by language"
          className="admin-select"
          onChange={(event) => setLanguage(event.target.value)}
          value={language}
        >
          <option value="">All languages</option>
          <option value="auto">Auto</option>
          <option value="en">English</option>
          <option value="bn">Bangla</option>
        </select>
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.88rem',
            color: 'var(--muted)',
          }}
        >
          <input
            checked={onlyWithImages}
            onChange={(event) => setOnlyWithImages(event.target.checked)}
            type="checkbox"
          />
          <span>With images only</span>
        </label>
        <button className="admin-btn primary" disabled={loading} type="submit">
          Search
        </button>
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty">Loading conversations…</p>
        ) : !data || data.items.length === 0 ? (
          <p className="admin-empty">No matching conversations found.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Conversation</th>
                <th>Language</th>
                <th>Messages</th>
                <th>Images</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((conv) => (
                <tr key={conv.id}>
                  <td>
                    <Link
                      className="admin-link"
                      href={`/admin/conversations/${conv.id}`}
                    >
                      {conv.title}
                    </Link>
                    <div className="admin-mono">{conv.id.slice(0, 12)}</div>
                    {conv.last_message_preview && (
                      <div
                        style={{
                          color: 'var(--muted)',
                          fontSize: '0.82rem',
                          marginTop: 4,
                        }}
                      >
                        {conv.last_message_preview}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className="admin-badge">
                      {conv.preferred_language}
                    </span>
                  </td>
                  <td>{conv.message_count}</td>
                  <td>
                    {conv.attachment_count > 0 ? (
                      <span className="admin-badge accent">
                        {conv.attachment_count}
                      </span>
                    ) : (
                      '0'
                    )}
                  </td>
                  <td className="admin-mono">
                    {formatTimestamp(conv.created_at)}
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

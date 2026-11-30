'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  Button,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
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
      <PageHeader
        actions={
          data ? (
            <Badge tone="neutral">
              {data.items.length} conversation
              {data.items.length === 1 ? '' : 's'}
            </Badge>
          ) : undefined
        }
        description="Inspect prospect chats, uploaded designs, and AI visual summaries."
        title="Conversations & Images"
      />

      <form className="admin-filter-card" onSubmit={handleSearchSubmit}>
        <div className="admin-filters">
          <label className="sr-only" htmlFor="conv-search">
            Search by title or conversation ID
          </label>
          <input
            aria-label="Search by title or conversation ID"
            className="admin-input"
            id="conv-search"
            maxLength={100}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by title or conversation ID…"
            value={search}
          />
          <label className="sr-only" htmlFor="conv-lang-filter">
            Filter by language
          </label>
          <select
            aria-label="Filter by language"
            className="admin-select"
            id="conv-lang-filter"
            onChange={(event) => setLanguage(event.target.value)}
            value={language}
          >
            <option value="">All languages</option>
            <option value="auto">Auto</option>
            <option value="en">English</option>
            <option value="bn">Bangla</option>
          </select>
          <label className="admin-check-label">
            <input
              checked={onlyWithImages}
              onChange={(event) => setOnlyWithImages(event.target.checked)}
              type="checkbox"
            />
            <span>With images only</span>
          </label>
          <Button disabled={loading} type="submit" variant="primary">
            Search
          </Button>
        </div>
      </form>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading conversations…
          </p>
        ) : !data || data.items.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Adjust your search query or filters to view matching prospect conversations."
              title="No matching conversations found."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Conversation</th>
                  <th>Language</th>
                  <th className="admin-num">Messages</th>
                  <th className="admin-num">Images</th>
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
                        <div className="admin-conv-preview">
                          {conv.last_message_preview}
                        </div>
                      )}
                    </td>
                    <td>
                      <Badge tone="neutral">{conv.preferred_language}</Badge>
                    </td>
                    <td className="admin-num">{conv.message_count}</td>
                    <td className="admin-num">
                      {conv.attachment_count > 0 ? (
                        <Badge tone="info">{conv.attachment_count}</Badge>
                      ) : (
                        '0'
                      )}
                    </td>
                    <td className="admin-timestamp">
                      {formatTimestamp(conv.created_at)}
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

'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { AdminOverview, adminFetch, formatTimestamp } from './lib';

export default function AdminOverviewPage() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    adminFetch<AdminOverview>('/api/admin/overview')
      .then(setData)
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Failed to load overview'),
      );
  }, []);

  if (error) {
    return (
      <div className="admin-container">
        <p className="error" role="alert">
          {error}
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="admin-container">
        <p className="admin-empty">Loading overview…</p>
      </div>
    );
  }

  const languageEntries = Object.entries(data.languages);

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Overview</h1>
          <p>Live snapshot of prospect conversations and shared designs.</p>
        </div>
        <Link className="admin-btn primary" href="/admin/conversations">
          Browse all conversations
        </Link>
      </header>

      <section className="admin-grid">
        <div className="admin-card">
          <div className="admin-stat-label">Conversations</div>
          <div className="admin-stat-value">{data.total_conversations}</div>
        </div>
        <div className="admin-card">
          <div className="admin-stat-label">Messages</div>
          <div className="admin-stat-value">{data.total_messages}</div>
        </div>
        <div className="admin-card">
          <div className="admin-stat-label">Shared Images</div>
          <div className="admin-stat-value">{data.total_attachments}</div>
        </div>
        <div className="admin-card">
          <div className="admin-stat-label">Languages</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            {languageEntries.length === 0 ? (
              <span className="admin-badge">None yet</span>
            ) : (
              languageEntries.map(([lang, count]) => (
                <span className="admin-badge accent" key={lang}>
                  {lang.toUpperCase()}: {count}
                </span>
              ))
            )}
          </div>
        </div>
      </section>

      <section>
        <div className="admin-header" style={{ marginBottom: 12 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
              Recent Conversations
            </h2>
          </div>
        </div>
        <div className="admin-table-wrap">
          {data.recent_conversations.length === 0 ? (
            <p className="admin-empty">No conversations recorded yet.</p>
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
                {data.recent_conversations.map((conv) => (
                  <tr key={conv.id}>
                    <td>
                      <Link
                        className="admin-link"
                        href={`/admin/conversations/${conv.id}`}
                      >
                        {conv.title}
                      </Link>
                      {conv.last_message_preview && (
                        <div style={{ color: 'var(--muted)', fontSize: '0.82rem', marginTop: 3 }}>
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
      </section>
    </div>
  );
}

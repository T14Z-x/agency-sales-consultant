'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { AdminOverview, adminFetch, formatTimestamp } from './lib';

const LANGUAGE_META: Record<string, { label: string; color: string }> = {
  auto: { label: 'Auto-matched', color: '#7c5cff' },
  en: { label: 'English', color: '#22c55e' },
  bn: { label: 'Bangla', color: '#f59e0b' },
};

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
        <p className="admin-empty">Loading dashboard…</p>
      </div>
    );
  }

  const avgMessages =
    data.total_conversations > 0
      ? (data.total_messages / data.total_conversations).toFixed(1)
      : '0';
  const maxBarMessages = Math.max(
    1,
    ...data.daily_activity.map((point) => point.messages),
  );

  // Build SVG donut segments for language distribution
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  const languageKeys = ['auto', 'en', 'bn'];
  const totalLang = Math.max(
    1,
    languageKeys.reduce((acc, key) => acc + (data.languages[key] ?? 0), 0),
  );
  let cumulativeOffset = 0;
  const donutSegments = languageKeys.map((key) => {
    const count = data.languages[key] ?? 0;
    const fraction = count / totalLang;
    const dashLength = fraction * circumference;
    const segment = {
      key,
      count,
      label: LANGUAGE_META[key]?.label ?? key.toUpperCase(),
      color: LANGUAGE_META[key]?.color ?? '#38bdf8',
      dashArray: `${dashLength} ${circumference - dashLength}`,
      dashOffset: -cumulativeOffset,
    };
    cumulativeOffset += dashLength;
    return segment;
  });

  const maxRecentMessages = Math.max(
    1,
    ...data.recent_conversations.map((conv) => conv.message_count),
  );

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Dashboard</h1>
          <p>Live overview of prospect consultations, activity, and shared designs.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <span className="admin-pill-tag">Last 7 Days</span>
          <Link className="admin-btn" href="/admin/conversations">
            All Conversations
          </Link>
        </div>
      </header>

      {/* Row 1: 4 KPI Cards */}
      <section className="admin-kpi-grid">
        <div className="admin-card">
          <div className="admin-kpi-top">
            <span>Total Conversations</span>
            <span>•••</span>
          </div>
          <div className="admin-kpi-value">{data.total_conversations}</div>
          <div className="admin-kpi-sub">
            <strong>Live</strong> stored in PostgreSQL
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-kpi-top">
            <span>Total Messages</span>
            <span>•••</span>
          </div>
          <div className="admin-kpi-value">{data.total_messages}</div>
          <div className="admin-kpi-sub">
            <strong>{avgMessages}</strong> avg per conversation
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-kpi-top">
            <span>Shared Designs</span>
            <span>•••</span>
          </div>
          <div className="admin-kpi-value">{data.total_attachments}</div>
          <div className="admin-kpi-sub">
            <strong>Vision</strong> analyzed &amp; summarized
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-kpi-top">
            <span>Active Languages</span>
            <span>•••</span>
          </div>
          <div className="admin-kpi-value">
            {Object.keys(data.languages).length}
          </div>
          <div className="admin-kpi-sub">
            <strong>Auto · EN · BN</strong> supported
          </div>
        </div>
      </section>

      {/* Row 2: Activity Bar Chart + Language Donut Chart */}
      <section className="admin-charts-row">
        <div className="admin-card">
          <div className="admin-card-head">
            <h2>Message Activity</h2>
            <span className="admin-pill-tag">Weekly</span>
          </div>
          <div className="admin-barchart">
            {data.daily_activity.map((point) => {
              const pct =
                point.messages === 0
                  ? 4
                  : Math.max(10, Math.round((point.messages / maxBarMessages) * 100));
              return (
                <div className="admin-bar-col" key={point.date}>
                  <div className="admin-bar-track">
                    <div className="admin-bar-tooltip">
                      <strong>{point.label}</strong>
                      <div>{point.messages} messages</div>
                      <div>{point.conversations} chats</div>
                    </div>
                    <div
                      className="admin-bar-fill"
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="admin-bar-label">{point.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="admin-card">
          <div className="admin-card-head">
            <h2>Language Breakdown</h2>
            <span className="admin-pill-tag">All Chats</span>
          </div>
          <div className="admin-donut-wrap">
            <div className="admin-donut-ring">
              <svg height="152" viewBox="0 0 152 152" width="152">
                <circle
                  cx="76"
                  cy="76"
                  fill="none"
                  r={radius}
                  stroke="rgba(255,255,255,0.07)"
                  strokeWidth="14"
                />
                {data.total_conversations > 0 &&
                  donutSegments.map(
                    (seg) =>
                      seg.count > 0 && (
                        <circle
                          cx="76"
                          cy="76"
                          fill="none"
                          key={seg.key}
                          r={radius}
                          stroke={seg.color}
                          strokeDasharray={seg.dashArray}
                          strokeDashoffset={seg.dashOffset}
                          strokeLinecap="butt"
                          strokeWidth="14"
                          transform="rotate(-90 76 76)"
                        />
                      ),
                  )}
              </svg>
              <div className="admin-donut-center">
                <strong>{data.total_conversations}</strong>
                <small>Total Chats</small>
              </div>
            </div>

            <div className="admin-donut-legend">
              {donutSegments.map((seg) => (
                <div className="admin-legend-item" key={seg.key}>
                  <span className="admin-legend-label">
                    <i
                      className="admin-legend-dot"
                      style={{ background: seg.color }}
                    />
                    {seg.label}
                  </span>
                  <span className="admin-legend-val">{seg.count}</span>
                </div>
              ))}
            </div>
          </div>

          <Link className="admin-full-btn" href="/admin/conversations">
            View Full Details
          </Link>
        </div>
      </section>

      {/* Row 3: Recent Conversations Table */}
      <section className="admin-table-wrap">
        <div
          className="admin-card-head"
          style={{ padding: '18px 20px 10px', marginBottom: 0 }}
        >
          <h2>Recent Conversations</h2>
          <Link className="admin-pill-tag" href="/admin/conversations" style={{ textDecoration: 'none' }}>
            All conversations →
          </Link>
        </div>

        {data.recent_conversations.length === 0 ? (
          <p className="admin-empty">No conversations recorded yet.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Conversation</th>
                <th>Language</th>
                <th>Images</th>
                <th>Status</th>
                <th>Engagement</th>
                <th>Started</th>
              </tr>
            </thead>
            <tbody>
              {data.recent_conversations.map((conv) => {
                const depthPct = Math.round(
                  (conv.message_count / maxRecentMessages) * 100,
                );
                return (
                  <tr key={conv.id}>
                    <td className="admin-mono">#{conv.id.slice(0, 7)}</td>
                    <td>
                      <Link
                        className="admin-link"
                        href={`/admin/conversations/${conv.id}`}
                      >
                        {conv.title}
                      </Link>
                      {conv.last_message_preview && (
                        <div
                          style={{
                            color: 'var(--ad-muted)',
                            fontSize: '0.78rem',
                            marginTop: 2,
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
                    <td>
                      {conv.attachment_count > 0 ? (
                        <span className="admin-badge accent">
                          {conv.attachment_count} img
                        </span>
                      ) : (
                        <span className="admin-mono">0</span>
                      )}
                    </td>
                    <td>
                      <span className="admin-status-dot">{conv.status}</span>
                    </td>
                    <td>
                      <div className="admin-progress">
                        <span className="admin-progress-bar">
                          <i style={{ width: `${Math.max(12, depthPct)}%` }} />
                        </span>
                        <span className="admin-mono">
                          {conv.message_count} msg
                        </span>
                      </div>
                    </td>
                    <td className="admin-mono">
                      {formatTimestamp(conv.created_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

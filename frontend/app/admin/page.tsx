'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import {
  AlertBanner,
  Badge,
  EmptyState,
  PageHeader,
} from '@/components/ui';
import { AdminOverview, adminFetch, formatTimestamp } from './lib';

const LANGUAGE_META: Record<string, { label: string; color: string }> = {
  auto: { label: 'Auto-matched', color: 'var(--chart-1)' },
  en: { label: 'English', color: 'var(--chart-2)' },
  bn: { label: 'Bangla', color: 'var(--chart-3)' },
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
        <PageHeader
          description="Live overview of prospect consultations, activity, and shared designs."
          title="Dashboard"
        />
        <AlertBanner title="Unable to load dashboard" tone="error">
          {error}
        </AlertBanner>
      </div>
    );
  }

  if (!data) {
    return (
      <div aria-busy="true" className="admin-container">
        <PageHeader
          description="Live overview of prospect consultations, activity, and shared designs."
          title="Dashboard"
        />
        <section aria-label="Loading metrics" className="admin-kpi-grid">
          {[0, 1, 2, 3].map((idx) => (
            <div className="admin-card admin-skeleton-card" key={idx}>
              <div className="admin-skeleton admin-skeleton-sm" />
              <div className="admin-skeleton admin-skeleton-lg" />
              <div className="admin-skeleton admin-skeleton-md" />
            </div>
          ))}
        </section>
        <p className="sr-only" role="status">
          Loading dashboard…
        </p>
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
  const weeklyMessages = data.daily_activity.reduce(
    (sum, point) => sum + point.messages,
    0,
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
      pct: data.total_conversations > 0 ? Math.round(fraction * 100) : 0,
      label: LANGUAGE_META[key]?.label ?? key.toUpperCase(),
      color: LANGUAGE_META[key]?.color ?? 'var(--chart-4)',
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
      <PageHeader
        actions={
          <div className="admin-header-actions">
            <Badge tone="neutral">Last 7 Days</Badge>
            <Link className="admin-btn" href="/admin/conversations">
              All Conversations
            </Link>
          </div>
        }
        description="Live overview of prospect consultations, activity, and shared designs."
        title="Dashboard"
      />

      {/* Row 1: 4 KPI Cards */}
      <section aria-label="Key metrics" className="admin-kpi-grid">
        <article className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">
            <span>Total Conversations</span>
            <Badge dot tone="success">
              Live
            </Badge>
          </div>
          <div className="admin-kpi-value">{data.total_conversations}</div>
          <div className="admin-kpi-sub">Stored in PostgreSQL</div>
        </article>

        <article className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">
            <span>Total Messages</span>
            <Badge tone="neutral">{weeklyMessages} / 7d</Badge>
          </div>
          <div className="admin-kpi-value">{data.total_messages}</div>
          <div className="admin-kpi-sub">
            <strong>{avgMessages}</strong> avg per conversation
          </div>
        </article>

        <article className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">
            <span>Shared Designs</span>
            <Badge tone="info">Vision</Badge>
          </div>
          <div className="admin-kpi-value">{data.total_attachments}</div>
          <div className="admin-kpi-sub">Analyzed &amp; summarized</div>
        </article>

        <article className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">
            <span>Active Languages</span>
            <Badge tone="neutral">EN · BN</Badge>
          </div>
          <div className="admin-kpi-value">
            {Object.keys(data.languages).length}
          </div>
          <div className="admin-kpi-sub">Auto-detected &amp; explicit</div>
        </article>
      </section>

      {/* Row 2: Activity Bar Chart + Language Donut Chart */}
      <section aria-label="Activity and language analytics" className="admin-charts-row">
        <div className="admin-card">
          <div className="admin-card-head">
            <div>
              <h2>Message Activity</h2>
              <p className="admin-card-sub">Daily prospect and consultant turns</p>
            </div>
            <Badge tone="neutral">Weekly</Badge>
          </div>
          <div className="admin-barchart">
            {data.daily_activity.map((point) => {
              const pct =
                point.messages === 0
                  ? 4
                  : Math.max(10, Math.round((point.messages / maxBarMessages) * 100));
              return (
                <div
                  aria-label={`${point.label}: ${point.messages} messages across ${point.conversations} conversations`}
                  className="admin-bar-col"
                  key={point.date}
                  tabIndex={0}
                >
                  <div className="admin-bar-track">
                    <div className="admin-bar-tooltip" role="tooltip">
                      <strong>{point.label}</strong>
                      <div>{point.messages} messages</div>
                      <div>{point.conversations} chats</div>
                    </div>
                    <div
                      className={`admin-bar-fill${
                        point.messages === 0 ? ' is-empty' : ''
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="admin-bar-label">{point.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="admin-card admin-card-flex">
          <div className="admin-card-head">
            <div>
              <h2>Language Breakdown</h2>
              <p className="admin-card-sub">Preferred conversation language</p>
            </div>
            <Badge tone="neutral">All Chats</Badge>
          </div>
          <div className="admin-donut-wrap">
            <div className="admin-donut-ring">
              <svg
                aria-label={`Language breakdown across ${data.total_conversations} conversations`}
                height="152"
                role="img"
                viewBox="0 0 152 152"
                width="152"
              >
                <circle
                  cx="76"
                  cy="76"
                  fill="none"
                  r={radius}
                  stroke="var(--border-subtle)"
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
                      aria-hidden="true"
                      className="admin-legend-dot"
                      style={{ background: seg.color }}
                    />
                    {seg.label}
                  </span>
                  <span className="admin-legend-val">
                    {seg.count}
                    <small className="admin-legend-pct">{seg.pct}%</small>
                  </span>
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
      <section aria-label="Recent conversations" className="admin-table-wrap">
        <div className="admin-table-head">
          <div>
            <h2>Recent Conversations</h2>
            <p className="admin-card-sub">Latest prospect sessions and message depth</p>
          </div>
          <Link className="admin-btn" href="/admin/conversations">
            All conversations →
          </Link>
        </div>

        {data.recent_conversations.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Prospect consultations will appear here once visitors start chatting."
              title="No conversations recorded yet"
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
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
                          <div className="admin-conv-preview">
                            {conv.last_message_preview}
                          </div>
                        )}
                      </td>
                      <td>
                        <Badge tone="neutral">{conv.preferred_language}</Badge>
                      </td>
                      <td>
                        {conv.attachment_count > 0 ? (
                          <Badge tone="info">{conv.attachment_count} img</Badge>
                        ) : (
                          <span className="admin-mono">0</span>
                        )}
                      </td>
                      <td>
                        <Badge
                          dot
                          tone={conv.status === 'active' ? 'success' : 'neutral'}
                        >
                          {conv.status}
                        </Badge>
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
          </div>
        )}
      </section>
    </div>
  );
}

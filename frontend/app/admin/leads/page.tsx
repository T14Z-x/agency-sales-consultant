'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AdminApiError,
  LeadListResponse,
  adminFetch,
  formatTimestamp,
} from '../lib';

export default function AdminLeadsPage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [search, setSearch] = useState('');
  const searchRef = useRef(search);
  searchRef.current = search;

  const [stage, setStage] = useState('');
  const [data, setData] = useState<LeadListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLeads = useCallback(
    async (qText: string, stageFilter: string) => {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      if (qText.trim()) {
        params.set('q', qText.trim());
      }
      if (stageFilter) {
        params.set('stage', stageFilter);
      }
      const qs = params.toString();
      try {
        const res = await adminFetch<LeadListResponse>(
          `/api/admin/leads${qs ? `?${qs}` : ''}`,
        );
        setData(res);
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          if (!redirectedRef.current) {
            redirectedRef.current = true;
            router.replace('/admin/login');
          }
          return;
        }
        setError(err instanceof Error ? err.message : 'Could not load leads');
      } finally {
        if (!redirectedRef.current) {
          setLoading(false);
        }
      }
    },
    [router],
  );

  useEffect(() => {
    void loadLeads(searchRef.current, stage);
  }, [stage, loadLeads]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    void loadLeads(search, stage);
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Leads &amp; Customer Profiles</h1>
          <p>
            Automatically extracted business requirements, qualification signals,
            and matched services.
          </p>
        </div>
      </header>

      <form className="admin-filters" onSubmit={handleSubmit}>
        <input
          aria-label="Search leads"
          className="admin-input"
          maxLength={100}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by company, contact, email, or ID…"
          value={search}
        />
        <select
          aria-label="Filter by stage"
          className="admin-select"
          onChange={(e) => setStage(e.target.value)}
          value={stage}
        >
          <option value="">All stages</option>
          <option value="new">New</option>
          <option value="discovery">Discovery</option>
          <option value="qualified">Qualified</option>
          <option value="handoff">Handoff</option>
          <option value="won">Won</option>
          <option value="lost">Lost</option>
        </select>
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
          <p className="admin-empty">Loading leads…</p>
        ) : !data ? (
          <p className="admin-empty">Leads are unavailable.</p>
        ) : data.items.length === 0 ? (
          <p className="admin-empty">
            No leads yet. Start a conversation on the chat page to extract facts
            automatically.
          </p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Lead / Business</th>
                <th>Stage</th>
                <th>Fit · Intent · Readiness</th>
                <th>Recommended Service</th>
                <th>Facts</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <Link
                      className="admin-link"
                      href={`/admin/leads/${lead.id}`}
                    >
                      {lead.company_name ||
                        lead.contact_name ||
                        lead.business_type ||
                        `Lead #${lead.id.slice(0, 8)}`}
                    </Link>
                    <div className="admin-mono">
                      {lead.contact_email || lead.business_type || lead.id.slice(0, 10)}
                    </div>
                  </td>
                  <td>
                    <span className="admin-status-dot">{lead.stage}</span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      <span className="admin-badge">Fit: {lead.fit_level}</span>
                      <span className="admin-badge">
                        Intent: {lead.intent_level}
                      </span>
                      <span className="admin-badge">
                        Ready: {lead.readiness_level}
                      </span>
                    </div>
                  </td>
                  <td>
                    {lead.recommended_services.length > 0 ? (
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {lead.recommended_services.map((slug) => (
                          <span className="admin-badge accent" key={slug}>
                            {slug}
                          </span>
                        ))}
                      </div>
                    ) : lead.recommended_service_slug ? (
                      <span className="admin-badge accent">
                        {lead.recommended_service_slug} (
                        {lead.recommendation_confidence})
                      </span>
                    ) : (
                      <span className="admin-mono">Needs discovery</span>
                    )}
                  </td>
                  <td>{lead.fact_count}</td>
                  <td className="admin-mono">
                    {formatTimestamp(lead.updated_at)}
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

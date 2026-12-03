'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
import {
  AdminApiError,
  LeadListResponse,
  adminFetch,
  formatTimestamp,
} from '../lib';

function stageTone(stage: string): BadgeTone {
  if (stage === 'won') return 'success';
  if (stage === 'qualified' || stage === 'handoff') return 'info';
  if (stage === 'lost') return 'danger';
  return 'neutral';
}

function signalTone(level: string): BadgeTone {
  const normalized = level.toLowerCase();
  if (normalized === 'high') return 'success';
  if (normalized === 'medium') return 'info';
  if (normalized === 'low') return 'warning';
  return 'neutral';
}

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
      <PageHeader
        actions={
          data ? (
            <Badge tone="neutral">
              {data.items.length} lead{data.items.length === 1 ? '' : 's'}
            </Badge>
          ) : undefined
        }
        description="Automatically extracted business requirements, qualification signals, and matched services."
        title="Leads & Customer Profiles"
      />

      <form className="admin-filter-card" onSubmit={handleSubmit}>
        <div className="admin-filters">
          <label className="sr-only" htmlFor="leads-search">
            Search leads
          </label>
          <input
            aria-label="Search leads"
            className="admin-input"
            id="leads-search"
            maxLength={100}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by company, contact, email, or ID…"
            value={search}
          />
          <label className="sr-only" htmlFor="leads-stage-filter">
            Filter by stage
          </label>
          <select
            aria-label="Filter by stage"
            className="admin-select"
            id="leads-stage-filter"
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
          <Button disabled={loading} type="submit" variant="primary">
            Search
          </Button>
        </div>
      </form>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading leads…
          </p>
        ) : !data ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Reload the page or verify backend connectivity to view leads."
              title="Leads are unavailable."
            />
          </div>
        ) : data.items.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="No leads yet. Start a conversation on the chat page to extract facts automatically."
              title="No matching leads found."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Lead / Business</th>
                  <th>Stage</th>
                  <th>Fit · Intent · Readiness</th>
                  <th>Recommended Service</th>
                  <th className="admin-num">Facts</th>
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
                        {lead.contact_email ||
                          lead.business_type ||
                          lead.id.slice(0, 10)}
                      </div>
                    </td>
                    <td>
                      <Badge dot tone={stageTone(lead.stage)}>
                        {lead.stage}
                      </Badge>
                    </td>
                    <td>
                      <div className="admin-actions-row">
                        <Badge tone={signalTone(lead.fit_level)}>
                          Fit: {lead.fit_level}
                        </Badge>
                        <Badge tone={signalTone(lead.intent_level)}>
                          Intent: {lead.intent_level}
                        </Badge>
                        <Badge tone={signalTone(lead.readiness_level)}>
                          Ready: {lead.readiness_level}
                        </Badge>
                      </div>
                    </td>
                    <td>
                      {lead.recommended_services.length > 0 ? (
                        <div className="admin-actions-row">
                          {lead.recommended_services.map((slug) => (
                            <Badge key={slug} tone="info">
                              {slug}
                            </Badge>
                          ))}
                        </div>
                      ) : lead.recommended_service_slug ? (
                        <Badge tone="info">
                          {lead.recommended_service_slug} (
                          {lead.recommendation_confidence})
                        </Badge>
                      ) : (
                        <span className="admin-mono">Needs discovery</span>
                      )}
                    </td>
                    <td className="admin-num">{lead.fact_count}</td>
                    <td className="admin-timestamp">
                      {formatTimestamp(lead.updated_at)}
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

'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  EmptyState,
  PageHeader,
} from '../../../../components/ui';
import {
  AdminApiError,
  LeadDetailResponse,
  adminFetch,
  formatTimestamp,
} from '../../lib';

function factTone(status: string): BadgeTone {
  if (status === 'confirmed' || status === 'corrected') return 'success';
  if (status === 'rejected') return 'danger';
  return 'warning';
}

export default function AdminLeadDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const redirectedRef = useRef(false);
  const leadId = params.id;

  const [lead, setLead] = useState<LeadDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [updatingFactId, setUpdatingFactId] = useState<string | null>(null);
  const [addingNote, setAddingNote] = useState(false);

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [stage, setStage] = useState('discovery');

  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [factEditText, setFactEditText] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const handleApiError = useCallback(
    (err: unknown, fallbackMessage: string): boolean => {
      if (err instanceof AdminApiError && err.status === 401) {
        if (!redirectedRef.current) {
          redirectedRef.current = true;
          router.replace('/admin/login');
        }
        return true;
      }
      setError(err instanceof Error ? err.message : fallbackMessage);
      return false;
    },
    [router],
  );

  const syncForm = (data: LeadDetailResponse) => {
    setContactName(data.contact_name ?? '');
    setContactEmail(data.contact_email ?? '');
    setContactPhone(data.contact_phone ?? '');
    setCompanyName(data.company_name ?? '');
    setStage(data.stage);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    adminFetch<LeadDetailResponse>(`/api/admin/leads/${leadId}`)
      .then((data) => {
        if (!cancelled) {
          setLead(data);
          syncForm(data);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        handleApiError(err, 'Could not load lead');
      })
      .finally(() => {
        if (!cancelled && !redirectedRef.current) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [leadId, handleApiError]);

  async function handleLeadUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<LeadDetailResponse>(
        `/api/admin/leads/${leadId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            contact_name: contactName,
            contact_email: contactEmail,
            contact_phone: contactPhone,
            company_name: companyName,
            stage,
          }),
        },
      );
      setLead(updated);
      syncForm(updated);
      setNotice('Lead details saved.');
    } catch (err) {
      handleApiError(err, 'Could not update lead');
    } finally {
      if (!redirectedRef.current) {
        setSaving(false);
      }
    }
  }

  async function handleFactAction(
    factId: string,
    status: 'confirmed' | 'corrected' | 'rejected',
    valueText?: string,
  ) {
    if (updatingFactId !== null) return;
    let trimmedValue: string | undefined;
    if (status === 'corrected') {
      trimmedValue = (valueText ?? '').trim();
      if (!trimmedValue) {
        setError('Fact value cannot be blank.');
        setNotice(null);
        return;
      }
    } else if (valueText !== undefined) {
      trimmedValue = valueText.trim();
    }

    setUpdatingFactId(factId);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<LeadDetailResponse>(
        `/api/admin/leads/${leadId}/facts/${factId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            confirmation_status: status,
            ...(trimmedValue !== undefined ? { value_text: trimmedValue } : {}),
          }),
        },
      );
      setLead(updated);
      setEditingFactId(null);
      setNotice(
        status === 'confirmed'
          ? 'Fact confirmed.'
          : status === 'corrected'
            ? 'Fact updated.'
            : 'Fact rejected.',
      );
    } catch (err) {
      handleApiError(err, 'Could not update fact');
    } finally {
      if (!redirectedRef.current) {
        setUpdatingFactId(null);
      }
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (addingNote || !noteBody.trim()) {
      return;
    }
    setAddingNote(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminFetch<LeadDetailResponse>(
        `/api/admin/leads/${leadId}/notes`,
        {
          method: 'POST',
          body: JSON.stringify({ body: noteBody.trim() }),
        },
      );
      setLead(updated);
      setNoteBody('');
      setNotice('Internal note added.');
    } catch (err) {
      handleApiError(err, 'Could not add note');
    } finally {
      if (!redirectedRef.current) {
        setAddingNote(false);
      }
    }
  }

  if (loading) {
    return (
      <div className="admin-container">
        <p className="admin-empty" role="status">
          Loading lead profile…
        </p>
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="admin-container">
        <div>
          <Link className="admin-link" href="/admin/leads">
            ← Back to leads
          </Link>
        </div>
        {error && <AlertBanner tone="error">{error}</AlertBanner>}
      </div>
    );
  }

  return (
    <div className="admin-container">
      <div>
        <Link className="admin-link" href="/admin/leads">
          ← Back to leads
        </Link>
      </div>

      <PageHeader
        actions={
          lead.conversation_id ? (
            <Link
              className="admin-btn primary"
              href={`/admin/conversations/${lead.conversation_id}`}
            >
              View Chat Transcript →
            </Link>
          ) : undefined
        }
        title={
          lead.company_name ||
          lead.contact_name ||
          `Lead #${lead.id.slice(0, 8)}`
        }
      />

      <div className="admin-meta-bar">
        <span className="admin-mono">{lead.id}</span>
        <Badge dot tone="info">
          {lead.stage}
        </Badge>
        <span>Updated {formatTimestamp(lead.updated_at)}</span>
      </div>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      {/* Intelligence & Recommendation Summary */}
      <section aria-label="Qualification summary" className="admin-kpi-grid">
        <div className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">Lead Fit</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.35rem' }}>
            {lead.fit_level}
          </div>
        </div>
        <div className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">Purchase Intent</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.35rem' }}>
            {lead.intent_level}
          </div>
        </div>
        <div className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">Readiness</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.35rem' }}>
            {lead.readiness_level}
          </div>
        </div>
        <div className="admin-card admin-kpi-card">
          <div className="admin-kpi-top">Recommended Services</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.05rem' }}>
            {lead.recommended_services.length > 0
              ? lead.recommended_services.join(' · ')
              : lead.recommended_service_slug ?? 'Needs discovery'}
          </div>
          <div className="admin-kpi-sub">
            {lead.requires_technical_review && (
              <strong>Discovery required · </strong>
            )}
            {lead.recommendation_reason ??
              `Missing: ${lead.missing_info.slice(0, 3).join(', ') || 'none'}`}
          </div>
        </div>
      </section>

      {/* Contact & Pipeline Stage */}
      <form className="admin-card" onSubmit={handleLeadUpdate}>
        <div className="admin-card-head">
          <div>
            <h2>Contact &amp; Pipeline Stage</h2>
            <p className="admin-card-sub">
              Keep prospect contact details and qualification stage up to date.
            </p>
          </div>
          <Button
            disabled={saving}
            loading={saving}
            type="submit"
            variant="primary"
          >
            {saving ? 'Saving…' : 'Save Details'}
          </Button>
        </div>
        <div className="admin-form-grid">
          <div className="admin-field">
            <label htmlFor="lead-company">Company</label>
            <input
              className="admin-input"
              disabled={saving}
              id="lead-company"
              maxLength={255}
              onChange={(e) => setCompanyName(e.target.value)}
              value={companyName}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-name">Contact Name</label>
            <input
              className="admin-input"
              disabled={saving}
              id="lead-name"
              maxLength={255}
              onChange={(e) => setContactName(e.target.value)}
              value={contactName}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-email">Email</label>
            <input
              className="admin-input"
              disabled={saving}
              id="lead-email"
              maxLength={255}
              onChange={(e) => setContactEmail(e.target.value)}
              type="email"
              value={contactEmail}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-phone">Phone</label>
            <input
              className="admin-input"
              disabled={saving}
              id="lead-phone"
              maxLength={64}
              onChange={(e) => setContactPhone(e.target.value)}
              value={contactPhone}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-stage">Stage</label>
            <select
              className="admin-select"
              disabled={saving}
              id="lead-stage"
              onChange={(e) => setStage(e.target.value)}
              value={stage}
            >
              <option value="new">New</option>
              <option value="discovery">Discovery</option>
              <option value="qualified">Qualified</option>
              <option value="handoff">Handoff</option>
              <option value="won">Won</option>
              <option value="lost">Lost</option>
            </select>
          </div>
        </div>
      </form>

      {/* Extracted Facts with Evidence */}
      <section className="admin-table-wrap">
        <div className="admin-table-head">
          <h2>Extracted Profile Facts</h2>
          <Badge tone="neutral">{lead.facts.length} facts</Badge>
        </div>
        {lead.facts.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Facts extracted from visitor messages will appear here with source evidence."
              title="No profile facts extracted yet."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Field</th>
                  <th>Value &amp; Evidence</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {lead.facts.map((fact) => (
                  <tr key={fact.id}>
                    <td>
                      <strong>{fact.field_name}</strong>
                      <div className="admin-mono">{fact.source}</div>
                    </td>
                    <td>
                      {editingFactId === fact.id ? (
                        <div className="admin-actions-row">
                          <input
                            aria-label={`Edit value for ${fact.field_name}`}
                            className="admin-input"
                            disabled={updatingFactId === fact.id}
                            maxLength={1000}
                            onChange={(e) => setFactEditText(e.target.value)}
                            value={factEditText}
                          />
                          <Button
                            disabled={updatingFactId === fact.id}
                            onClick={() =>
                              void handleFactAction(
                                fact.id,
                                'corrected',
                                factEditText,
                              )
                            }
                            size="sm"
                            variant="primary"
                          >
                            Save
                          </Button>
                          <Button
                            disabled={updatingFactId === fact.id}
                            onClick={() => setEditingFactId(null)}
                            size="sm"
                            variant="secondary"
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div>{fact.value_text}</div>
                          {fact.evidence_quote && (
                            <div className="admin-field-hint">
                              Evidence: &ldquo;{fact.evidence_quote}&rdquo;
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td>
                      <Badge dot tone={factTone(fact.confirmation_status)}>
                        {fact.confirmation_status}
                      </Badge>
                    </td>
                    <td>
                      <div className="admin-actions-row">
                        <Button
                          disabled={updatingFactId === fact.id}
                          onClick={() =>
                            void handleFactAction(fact.id, 'confirmed')
                          }
                          size="sm"
                          variant="primary"
                        >
                          Confirm
                        </Button>
                        <Button
                          disabled={updatingFactId === fact.id}
                          onClick={() => {
                            setEditingFactId(fact.id);
                            setFactEditText(fact.value_text);
                          }}
                          size="sm"
                          variant="secondary"
                        >
                          Edit
                        </Button>
                        <Button
                          disabled={updatingFactId === fact.id}
                          onClick={() =>
                            void handleFactAction(fact.id, 'rejected')
                          }
                          size="sm"
                          variant="danger"
                        >
                          Reject
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Internal Notes */}
      <section className="admin-card">
        <div className="admin-card-head">
          <div>
            <h2>Internal Sales Notes</h2>
            <p className="admin-card-sub">
              Private context for account executives and sales operators.
            </p>
          </div>
          <Badge tone="neutral">{lead.notes.length} notes</Badge>
        </div>
        <form
          className="admin-filters"
          onSubmit={handleAddNote}
          style={{ marginBottom: 'var(--space-4)' }}
        >
          <label className="sr-only" htmlFor="lead-internal-note">
            Internal sales note
          </label>
          <input
            aria-label="Internal sales note"
            className="admin-input"
            disabled={addingNote}
            id="lead-internal-note"
            maxLength={2000}
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Add a note for your team…"
            value={noteBody}
          />
          <Button
            disabled={addingNote}
            loading={addingNote}
            type="submit"
            variant="primary"
          >
            {addingNote ? 'Adding…' : 'Add Note'}
          </Button>
        </form>
        {lead.notes.length === 0 ? (
          <p className="admin-muted">No notes yet.</p>
        ) : (
          <div className="admin-stack-sm">
            {lead.notes.map((note) => (
              <div className="admin-msg" key={note.id}>
                <div className="admin-msg-meta">
                  <span>{note.author_name ?? 'Team'}</span>
                  <span className="admin-timestamp">
                    {formatTimestamp(note.created_at)}
                  </span>
                </div>
                <p className="admin-msg-body">{note.body}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

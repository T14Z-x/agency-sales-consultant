'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { LeadDetailResponse, adminFetch, formatTimestamp } from '../../lib';

export default function AdminLeadDetailPage() {
  const params = useParams<{ id: string }>();
  const leadId = params.id;

  const [lead, setLead] = useState<LeadDetailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [stage, setStage] = useState('discovery');

  const [editingFactId, setEditingFactId] = useState<string | null>(null);
  const [factEditText, setFactEditText] = useState('');
  const [noteBody, setNoteBody] = useState('');

  const syncForm = (data: LeadDetailResponse) => {
    setContactName(data.contact_name ?? '');
    setContactEmail(data.contact_email ?? '');
    setContactPhone(data.contact_phone ?? '');
    setCompanyName(data.company_name ?? '');
    setStage(data.stage);
  };

  const loadLead = useCallback(async () => {
    setError(null);
    try {
      const data = await adminFetch<LeadDetailResponse>(
        `/api/admin/leads/${leadId}`,
      );
      setLead(data);
      syncForm(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load lead');
    }
  }, [leadId]);

  useEffect(() => {
    void loadLead();
  }, [loadLead]);

  async function handleLeadUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update lead');
    } finally {
      setSaving(false);
    }
  }

  async function handleFactAction(
    factId: string,
    status: 'confirmed' | 'corrected' | 'rejected',
    valueText?: string,
  ) {
    setError(null);
    try {
      const updated = await adminFetch<LeadDetailResponse>(
        `/api/admin/leads/${leadId}/facts/${factId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            confirmation_status: status,
            ...(valueText !== undefined ? { value_text: valueText } : {}),
          }),
        },
      );
      setLead(updated);
      setEditingFactId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update fact');
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!noteBody.trim()) {
      return;
    }
    setError(null);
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add note');
    }
  }

  if (error && !lead) {
    return (
      <div className="admin-container">
        <Link className="admin-link" href="/admin/leads">
          ← Back to leads
        </Link>
        <p className="error" role="alert">
          {error}
        </p>
      </div>
    );
  }

  if (!lead) {
    return (
      <div className="admin-container">
        <p className="admin-empty">Loading lead profile…</p>
      </div>
    );
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <Link className="admin-link" href="/admin/leads">
            ← Back to leads
          </Link>
          <h1 style={{ marginTop: 8 }}>
            {lead.company_name ||
              lead.contact_name ||
              `Lead #${lead.id.slice(0, 8)}`}
          </h1>
          <p>
            <span className="admin-mono">{lead.id}</span> · Updated{' '}
            {formatTimestamp(lead.updated_at)}
          </p>
        </div>

        {lead.conversation_id && (
          <Link
            className="admin-btn primary"
            href={`/admin/conversations/${lead.conversation_id}`}
          >
            View Chat Transcript →
          </Link>
        )}
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {/* Intelligence & Recommendation Summary */}
      <section className="admin-kpi-grid">
        <div className="admin-card">
          <div className="admin-kpi-top">Lead Fit</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.4rem' }}>
            {lead.fit_level}
          </div>
        </div>
        <div className="admin-card">
          <div className="admin-kpi-top">Purchase Intent</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.4rem' }}>
            {lead.intent_level}
          </div>
        </div>
        <div className="admin-card">
          <div className="admin-kpi-top">Readiness</div>
          <div className="admin-kpi-value" style={{ fontSize: '1.4rem' }}>
            {lead.readiness_level}
          </div>
        </div>
        <div className="admin-card">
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
          <h2>Contact &amp; Pipeline Stage</h2>
          <button className="admin-btn primary" disabled={saving} type="submit">
            {saving ? 'Saving…' : 'Save Details'}
          </button>
        </div>
        <div className="admin-grid">
          <div className="admin-field">
            <label htmlFor="lead-company">Company</label>
            <input
              className="admin-input"
              id="lead-company"
              onChange={(e) => setCompanyName(e.target.value)}
              value={companyName}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-name">Contact Name</label>
            <input
              className="admin-input"
              id="lead-name"
              onChange={(e) => setContactName(e.target.value)}
              value={contactName}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-email">Email</label>
            <input
              className="admin-input"
              id="lead-email"
              onChange={(e) => setContactEmail(e.target.value)}
              type="email"
              value={contactEmail}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-phone">Phone</label>
            <input
              className="admin-input"
              id="lead-phone"
              onChange={(e) => setContactPhone(e.target.value)}
              value={contactPhone}
            />
          </div>
          <div className="admin-field">
            <label htmlFor="lead-stage">Stage</label>
            <select
              className="admin-select"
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
        <div
          className="admin-card-head"
          style={{ padding: '18px 20px 10px', marginBottom: 0 }}
        >
          <h2>Extracted Profile Facts</h2>
          <span className="admin-pill-tag">{lead.facts.length} facts</span>
        </div>
        {lead.facts.length === 0 ? (
          <p className="admin-empty">No profile facts extracted yet.</p>
        ) : (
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
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          className="admin-input"
                          onChange={(e) => setFactEditText(e.target.value)}
                          value={factEditText}
                        />
                        <button
                          className="admin-btn primary"
                          onClick={() =>
                            void handleFactAction(
                              fact.id,
                              'corrected',
                              factEditText,
                            )
                          }
                          type="button"
                        >
                          Save
                        </button>
                        <button
                          className="admin-btn"
                          onClick={() => setEditingFactId(null)}
                          type="button"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <div>{fact.value_text}</div>
                        {fact.evidence_quote && (
                          <div
                            style={{
                              color: 'var(--ad-muted)',
                              fontSize: '0.78rem',
                              marginTop: 4,
                            }}
                          >
                            Evidence: &ldquo;{fact.evidence_quote}&rdquo;
                          </div>
                        )}
                      </>
                    )}
                  </td>
                  <td>
                    <span
                      className={`admin-badge${
                        fact.confirmation_status === 'confirmed' ||
                        fact.confirmation_status === 'corrected'
                          ? ' accent'
                          : ''
                      }`}
                    >
                      {fact.confirmation_status}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        className="admin-btn primary"
                        onClick={() =>
                          void handleFactAction(fact.id, 'confirmed')
                        }
                        type="button"
                      >
                        Confirm
                      </button>
                      <button
                        className="admin-btn"
                        onClick={() => {
                          setEditingFactId(fact.id);
                          setFactEditText(fact.value_text);
                        }}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className="admin-btn danger"
                        onClick={() =>
                          void handleFactAction(fact.id, 'rejected')
                        }
                        type="button"
                      >
                        Reject
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {/* Internal Notes */}
      <section className="admin-card">
        <div className="admin-card-head">
          <h2>Internal Sales Notes</h2>
        </div>
        <form
          onSubmit={handleAddNote}
          style={{ display: 'flex', gap: 10, marginBottom: 16 }}
        >
          <input
            className="admin-input"
            onChange={(e) => setNoteBody(e.target.value)}
            placeholder="Add a note for your team…"
            value={noteBody}
          />
          <button className="admin-btn primary" type="submit">
            Add Note
          </button>
        </form>
        {lead.notes.length === 0 ? (
          <p style={{ color: 'var(--ad-muted)', margin: 0 }}>No notes yet.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {lead.notes.map((note) => (
              <div
                key={note.id}
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  border: '1px solid var(--ad-border)',
                  background: 'var(--ad-bg)',
                }}
              >
                <div className="admin-mono" style={{ marginBottom: 4 }}>
                  {note.author_name ?? 'Team'} ·{' '}
                  {formatTimestamp(note.created_at)}
                </div>
                <div>{note.body}</div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

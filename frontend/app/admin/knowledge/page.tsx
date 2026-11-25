'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AdminApiError,
  AdminUser,
  KnowledgeCategory,
  KnowledgeDocItem,
  adminFetch,
} from '../lib';

const CATEGORY_LABELS: Record<KnowledgeCategory, string> = {
  faq: 'FAQ',
  engagement_model: 'Engagement Model',
  policy: 'Policy',
  process: 'Process',
  portfolio: 'Portfolio / Case Study',
  agency_profile: 'Agency Profile',
};

export default function AdminKnowledgePage() {
  const router = useRouter();
  const redirectedRef = useRef(false);

  const [docs, setDocs] = useState<KnowledgeDocItem[] | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<KnowledgeCategory>('faq');
  const [audience, setAudience] = useState<'customer_facing' | 'internal_only'>(
    'customer_facing',
  );
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [actingId, setActingId] = useState<string | null>(null);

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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (filterCategory) {
      params.set('category', filterCategory);
    }
    if (filterStatus) {
      params.set('approval_status', filterStatus);
    }
    const qs = params.toString();
    try {
      const [list, user] = await Promise.all([
        adminFetch<KnowledgeDocItem[]>(
          `/api/admin/knowledge${qs ? `?${qs}` : ''}`,
        ),
        adminFetch<AdminUser>('/api/admin/auth/me'),
      ]);
      setDocs(list);
      setMe(user);
    } catch (err) {
      handleApiError(err, 'Could not load knowledge docs');
    } finally {
      if (!redirectedRef.current) {
        setLoading(false);
      }
    }
  }, [filterCategory, filterStatus, handleApiError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const isAdmin = me?.role === 'admin';

  function openNewForm() {
    setEditingId(null);
    setTitle('');
    setCategory('faq');
    setAudience('customer_facing');
    setContent('');
    setError(null);
    setNotice(null);
    setShowForm(true);
  }

  function openEditForm(doc: KnowledgeDocItem) {
    setEditingId(doc.id);
    setTitle(doc.title);
    setCategory(doc.category);
    setAudience(doc.audience);
    setContent(doc.content);
    setError(null);
    setNotice(null);
    setShowForm(true);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin || saving) {
      return;
    }
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (trimmedTitle.length < 3 || trimmedTitle.length > 255) {
      setError('Title must be between 3 and 255 characters.');
      setNotice(null);
      return;
    }
    if (trimmedContent.length < 10 || trimmedContent.length > 8000) {
      setError('Content must be between 10 and 8000 characters.');
      setNotice(null);
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const payload = {
      title: trimmedTitle,
      category,
      audience,
      content: trimmedContent,
    };
    try {
      if (editingId) {
        await adminFetch(`/api/admin/knowledge/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setNotice(
          'Knowledge document updated and reset to draft for re-approval.',
        );
      } else {
        await adminFetch('/api/admin/knowledge', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setNotice('Knowledge document created as draft.');
      }
      setShowForm(false);
      await loadAll();
    } catch (err) {
      handleApiError(err, 'Could not save knowledge doc');
    } finally {
      if (!redirectedRef.current) {
        setSaving(false);
      }
    }
  }

  async function handleAction(docId: string, action: 'approve' | 'archive') {
    if (!isAdmin || actingId !== null) {
      return;
    }
    const confirmMessage =
      action === 'approve'
        ? 'Approve this knowledge document? Customer-facing approved documents are shared with the AI consultant.'
        : 'Archive this knowledge document? It will no longer be shared with the AI consultant.';
    if (!window.confirm(confirmMessage)) {
      return;
    }

    setActingId(docId);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/knowledge/${docId}/${action}`, {
        method: 'POST',
      });
      setNotice(
        action === 'approve'
          ? 'Knowledge document approved.'
          : 'Knowledge document archived.',
      );
      await loadAll();
    } catch (err) {
      handleApiError(err, `Could not ${action} doc`);
    } finally {
      if (!redirectedRef.current) {
        setActingId(null);
      }
    }
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <h1>Approved Knowledge Base</h1>
          <p>
            Only <strong>approved</strong> and{' '}
            <strong>customer-facing</strong> entries are shared with the AI
            consultant.
          </p>
        </div>
        {isAdmin && (
          <button
            className="admin-btn primary"
            onClick={openNewForm}
            type="button"
          >
            + Add Knowledge Doc
          </button>
        )}
      </header>

      <div className="admin-filters">
        <select
          aria-label="Filter by category"
          className="admin-select"
          onChange={(e) => setFilterCategory(e.target.value)}
          value={filterCategory}
        >
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by approval status"
          className="admin-select"
          onChange={(e) => setFilterStatus(e.target.value)}
          value={filterStatus}
        >
          <option value="">All statuses</option>
          <option value="approved">Approved</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <div className="admin-banner success" role="status">
          <span>{notice}</span>
        </div>
      )}

      {showForm && (
        <form
          className="admin-card"
          noValidate
          onSubmit={handleSave}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <h2 style={{ margin: 0, fontSize: '1.05rem' }}>
            {editingId
              ? 'Edit Knowledge Doc (resets to Draft for re-approval)'
              : 'New Knowledge Doc'}
          </h2>
          <div className="admin-field">
            <label htmlFor="kb-title">Title</label>
            <input
              className="admin-input"
              disabled={saving}
              id="kb-title"
              maxLength={255}
              onChange={(e) => setTitle(e.target.value)}
              required
              value={title}
            />
          </div>
          <div className="admin-grid">
            <div className="admin-field">
              <label htmlFor="kb-category">Category</label>
              <select
                className="admin-select"
                disabled={saving}
                id="kb-category"
                onChange={(e) =>
                  setCategory(e.target.value as KnowledgeCategory)
                }
                value={category}
              >
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label htmlFor="kb-audience">Audience</label>
              <select
                className="admin-select"
                disabled={saving}
                id="kb-audience"
                onChange={(e) =>
                  setAudience(
                    e.target.value as 'customer_facing' | 'internal_only',
                  )
                }
                value={audience}
              >
                <option value="customer_facing">Customer facing</option>
                <option value="internal_only">Internal only (never sent to AI)</option>
              </select>
            </div>
          </div>
          <div className="admin-field">
            <label htmlFor="kb-content">Approved Content</label>
            <textarea
              className="admin-input"
              disabled={saving}
              id="kb-content"
              maxLength={8000}
              onChange={(e) => setContent(e.target.value)}
              required
              rows={4}
              value={content}
            />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="admin-btn primary" disabled={saving} type="submit">
              {saving ? 'Saving…' : 'Save Document'}
            </button>
            <button
              className="admin-btn"
              disabled={saving}
              onClick={() => setShowForm(false)}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty">Loading knowledge base…</p>
        ) : !docs ? (
          <p className="admin-empty">Knowledge documents are unavailable.</p>
        ) : docs.length === 0 ? (
          <p className="admin-empty">No knowledge documents found.</p>
        ) : (
          <table className="admin-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Category · Audience</th>
                <th>Status</th>
                {isAdmin && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc.id}>
                  <td>
                    <strong style={{ fontSize: '0.95rem' }}>{doc.title}</strong>
                    <div
                      style={{
                        color: 'var(--ad-muted)',
                        fontSize: '0.84rem',
                        marginTop: 5,
                        maxWidth: 520,
                      }}
                    >
                      {doc.content}
                    </div>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="admin-badge">
                        {CATEGORY_LABELS[doc.category] ?? doc.category}
                      </span>
                      <span className="admin-badge">{doc.audience}</span>
                    </div>
                  </td>
                  <td>
                    <span
                      className={`admin-badge${
                        doc.approval_status === 'approved' ? ' accent' : ''
                      }`}
                    >
                      {doc.approval_status}
                    </span>
                  </td>
                  {isAdmin && (
                    <td>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          className="admin-btn"
                          disabled={actingId === doc.id}
                          onClick={() => openEditForm(doc)}
                          type="button"
                        >
                          Edit
                        </button>
                        {doc.approval_status !== 'approved' && (
                          <button
                            className="admin-btn primary"
                            disabled={actingId === doc.id}
                            onClick={() => void handleAction(doc.id, 'approve')}
                            type="button"
                          >
                            Approve
                          </button>
                        )}
                        {doc.approval_status !== 'archived' && (
                          <button
                            className="admin-btn danger"
                            disabled={actingId === doc.id}
                            onClick={() => void handleAction(doc.id, 'archive')}
                            type="button"
                          >
                            Archive
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

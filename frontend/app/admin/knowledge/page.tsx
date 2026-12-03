'use client';

import { useRouter } from 'next/navigation';
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  BadgeTone,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../components/ui';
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

function approvalTone(status: string): BadgeTone {
  if (status === 'approved') return 'success';
  if (status === 'draft') return 'warning';
  return 'neutral';
}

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
  const [pendingAction, setPendingAction] = useState<{
    doc: KnowledgeDocItem;
    action: 'approve' | 'archive';
  } | null>(null);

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

  async function executeAction() {
    if (!isAdmin || !pendingAction || actingId !== null) {
      return;
    }
    const { doc, action } = pendingAction;
    setActingId(doc.id);
    setPendingAction(null);
    setError(null);
    setNotice(null);
    try {
      await adminFetch(`/api/admin/knowledge/${doc.id}/${action}`, {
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
      <PageHeader
        actions={
          isAdmin ? (
            <Button onClick={openNewForm} variant="primary">
              + Add Knowledge Doc
            </Button>
          ) : undefined
        }
        description="Only approved and customer-facing entries are shared with the AI consultant."
        title="Approved Knowledge Base"
      />

      <div className="admin-filter-card">
        <div className="admin-filters">
          <label className="sr-only" htmlFor="kb-filter-category">
            Filter by category
          </label>
          <select
            aria-label="Filter by category"
            className="admin-select"
            id="kb-filter-category"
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
          <label className="sr-only" htmlFor="kb-filter-status">
            Filter by approval status
          </label>
          <select
            aria-label="Filter by approval status"
            className="admin-select"
            id="kb-filter-status"
            onChange={(e) => setFilterStatus(e.target.value)}
            value={filterStatus}
          >
            <option value="">All statuses</option>
            <option value="approved">Approved</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </div>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}
      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}

      {showForm && (
        <form
          className="admin-card admin-stack"
          noValidate
          onSubmit={handleSave}
        >
          <div className="admin-card-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>
                {editingId
                  ? 'Edit Knowledge Doc (resets to Draft for re-approval)'
                  : 'New Knowledge Doc'}
              </h2>
              <p className="admin-card-sub">
                Author approved policies, FAQs, and process guidance for the AI consultant.
              </p>
            </div>
          </div>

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

          <div className="admin-form-grid">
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
                <option value="internal_only">
                  Internal only (never sent to AI)
                </option>
              </select>
            </div>
          </div>

          <div className="admin-field">
            <label htmlFor="kb-content">Approved Content</label>
            <textarea
              className="admin-textarea"
              disabled={saving}
              id="kb-content"
              maxLength={8000}
              onChange={(e) => setContent(e.target.value)}
              required
              rows={4}
              value={content}
            />
          </div>

          <div className="admin-form-actions">
            <div className="admin-actions-row">
              <Button
                disabled={saving}
                loading={saving}
                type="submit"
                variant="primary"
              >
                {saving ? 'Saving…' : 'Save Document'}
              </Button>
              <Button
                disabled={saving}
                onClick={() => setShowForm(false)}
                variant="secondary"
              >
                Cancel
              </Button>
            </div>
          </div>
        </form>
      )}

      <div className="admin-table-wrap">
        {loading ? (
          <p className="admin-empty" role="status">
            Loading knowledge base…
          </p>
        ) : !docs ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Unable to load knowledge documents."
              title="Knowledge documents are unavailable."
            />
          </div>
        ) : docs.length === 0 ? (
          <div className="admin-table-empty">
            <EmptyState
              description="Adjust your filters or create a new knowledge document."
              title="No knowledge documents found."
            />
          </div>
        ) : (
          <div className="admin-table-scroll">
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
                      <strong>{doc.title}</strong>
                      <div className="admin-field-hint">{doc.content}</div>
                    </td>
                    <td>
                      <div className="admin-actions-row">
                        <Badge tone="neutral">
                          {CATEGORY_LABELS[doc.category] ?? doc.category}
                        </Badge>
                        <Badge
                          tone={
                            doc.audience === 'customer_facing'
                              ? 'info'
                              : 'warning'
                          }
                        >
                          {doc.audience}
                        </Badge>
                      </div>
                    </td>
                    <td>
                      <Badge dot tone={approvalTone(doc.approval_status)}>
                        {doc.approval_status}
                      </Badge>
                    </td>
                    {isAdmin && (
                      <td>
                        <div className="admin-actions-row">
                          <Button
                            disabled={actingId === doc.id}
                            onClick={() => openEditForm(doc)}
                            size="sm"
                            variant="secondary"
                          >
                            Edit
                          </Button>
                          {doc.approval_status !== 'approved' && (
                            <Button
                              disabled={actingId === doc.id}
                              onClick={() =>
                                setPendingAction({ doc, action: 'approve' })
                              }
                              size="sm"
                              variant="primary"
                            >
                              Approve
                            </Button>
                          )}
                          {doc.approval_status !== 'archived' && (
                            <Button
                              disabled={actingId === doc.id}
                              onClick={() =>
                                setPendingAction({ doc, action: 'archive' })
                              }
                              size="sm"
                              variant="danger"
                            >
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        busy={actingId !== null}
        cancelLabel="Cancel"
        confirmLabel={
          pendingAction?.action === 'approve'
            ? 'Approve document'
            : 'Archive document'
        }
        consequence={
          pendingAction?.action === 'approve'
            ? 'Customer-facing approved documents are immediately shared with the AI consultant.'
            : 'This document will no longer be shared with the AI consultant.'
        }
        description={
          pendingAction?.action === 'approve'
            ? `Approve "${pendingAction.doc.title}"?`
            : `Archive "${pendingAction?.doc.title ?? ''}"?`
        }
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void executeAction()}
        open={pendingAction !== null}
        title={
          pendingAction?.action === 'approve'
            ? 'Approve knowledge document'
            : 'Archive knowledge document'
        }
        tone={pendingAction?.action === 'archive' ? 'danger' : 'primary'}
      />
    </div>
  );
}

'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  AlertBanner,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  PageHeader,
} from '../../../../components/ui';
import {
  AdminApiError,
  AdminAttachmentDetail,
  AdminConversationDetail,
  AdminUser,
  adminFetch,
  apiBaseUrl,
  formatTimestamp,
} from '../../lib';

export default function AdminConversationDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const redirectedRef = useRef(false);
  const conversationId = params.id;

  const [conversation, setConversation] =
    useState<AdminConversationDetail | null>(null);
  const [me, setMe] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [lightbox, setLightbox] = useState<AdminAttachmentDetail | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      adminFetch<AdminConversationDetail>(
        `/api/admin/conversations/${conversationId}`,
      ),
      adminFetch<AdminUser>('/api/admin/auth/me'),
    ])
      .then(([conv, user]) => {
        if (!cancelled) {
          setConversation(conv);
          setMe(user);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof AdminApiError && err.status === 401) {
          if (!redirectedRef.current) {
            redirectedRef.current = true;
            router.replace('/admin/login');
          }
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Could not load conversation',
        );
      })
      .finally(() => {
        if (!cancelled && !redirectedRef.current) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, router]);

  useEffect(() => {
    if (!lightbox) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLightbox(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [lightbox]);

  async function executeDelete() {
    if (deleting || me?.role !== 'admin') return;
    setDeleting(true);
    setError(null);
    try {
      await adminFetch(`/api/admin/conversations/${conversationId}`, {
        method: 'DELETE',
      });
      setConfirmDeleteOpen(false);
      router.replace('/admin/conversations');
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        if (!redirectedRef.current) {
          redirectedRef.current = true;
          router.replace('/admin/login');
        }
        return;
      }
      setError(
        err instanceof Error ? err.message : 'Could not delete conversation',
      );
      setDeleting(false);
      setConfirmDeleteOpen(false);
    }
  }

  if (loading) {
    return (
      <div className="admin-container">
        <p className="admin-empty" role="status">
          Loading conversation…
        </p>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="admin-container">
        <div>
          <Link className="admin-link" href="/admin/conversations">
            ← Back to conversations
          </Link>
        </div>
        {error && <AlertBanner tone="error">{error}</AlertBanner>}
      </div>
    );
  }

  return (
    <div className="admin-container">
      <div>
        <Link className="admin-link" href="/admin/conversations">
          ← Back to conversations
        </Link>
      </div>

      <PageHeader
        actions={
          me?.role === 'admin' ? (
            <Button
              disabled={deleting}
              loading={deleting}
              onClick={() => setConfirmDeleteOpen(true)}
              variant="danger"
            >
              {deleting ? 'Deleting…' : 'Delete conversation'}
            </Button>
          ) : undefined
        }
        title={conversation.title}
      />

      <div className="admin-meta-bar">
        <span className="admin-mono">{conversation.id}</span>
        <Badge tone="neutral">{conversation.preferred_language}</Badge>
        <span>Started {formatTimestamp(conversation.created_at)}</span>
        <span>
          {conversation.messages.length} message
          {conversation.messages.length === 1 ? '' : 's'}
        </span>
      </div>

      {error && <AlertBanner tone="error">{error}</AlertBanner>}

      <section aria-label="Conversation transcript" className="admin-transcript">
        {conversation.messages.length === 0 ? (
          <EmptyState
            description="No messages have been recorded for this conversation."
            title="No messages in this conversation."
          />
        ) : (
          conversation.messages.map((message) => (
            <article className={`admin-msg ${message.role}`} key={message.id}>
              <div className="admin-msg-meta">
                <span>
                  #{message.sequence_no} ·{' '}
                  {message.role === 'assistant' ? 'AI Consultant' : 'Visitor'}
                </span>
                <span className="admin-timestamp">
                  {formatTimestamp(message.created_at)}
                </span>
              </div>

              <p className="admin-msg-body">{message.content}</p>

              {message.attachment && (
                <div className="admin-attachment-box">
                  <button
                    aria-label={`Inspect ${message.attachment.original_filename}`}
                    className="admin-btn"
                    onClick={() => setLightbox(message.attachment)}
                    style={{ padding: 0, border: 0, background: 'transparent' }}
                    type="button"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      alt={message.attachment.original_filename}
                      className="admin-attachment-thumb"
                      src={`${apiBaseUrl}${message.attachment.url}`}
                    />
                  </button>
                  <div className="admin-summary-box">
                    <strong>
                      AI Visual Summary ({message.attachment.original_filename})
                    </strong>
                    <p>
                      {message.attachment.visual_summary ??
                        'No visual summary recorded for this image.'}
                    </p>
                  </div>
                </div>
              )}
            </article>
          ))
        )}
      </section>

      <ConfirmDialog
        busy={deleting}
        cancelLabel="Cancel"
        confirmLabel={deleting ? 'Deleting…' : 'Delete permanently'}
        consequence="This permanently removes the conversation transcript and all uploaded image attachments. This action cannot be undone."
        description={`Delete "${conversation.title}" and all its uploaded images permanently?`}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => void executeDelete()}
        open={confirmDeleteOpen}
        title="Delete conversation"
        tone="danger"
      />

      {lightbox && (
        <div
          aria-label={lightbox.original_filename}
          aria-modal="true"
          className="lightbox"
          onClick={() => setLightbox(null)}
          role="dialog"
        >
          <Button
            aria-label="Close image preview"
            onClick={() => setLightbox(null)}
            size="sm"
            style={{ position: 'absolute', top: 16, right: 16 }}
            variant="secondary"
          >
            Close
          </Button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={lightbox.original_filename}
            onClick={(event) => event.stopPropagation()}
            src={`${apiBaseUrl}${lightbox.url}`}
          />
        </div>
      )}
    </div>
  );
}

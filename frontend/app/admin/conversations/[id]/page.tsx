'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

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

  async function handleDelete() {
    if (deleting || me?.role !== 'admin') return;
    if (
      !window.confirm(
        'Delete this conversation and all its uploaded images permanently?',
      )
    ) {
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await adminFetch(`/api/admin/conversations/${conversationId}`, {
        method: 'DELETE',
      });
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
    }
  }

  if (loading) {
    return (
      <div className="admin-container">
        <p className="admin-empty">Loading conversation…</p>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div className="admin-container">
        <Link className="admin-link" href="/admin/conversations">
          ← Back to conversations
        </Link>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="admin-container">
      <header className="admin-header">
        <div>
          <Link className="admin-link" href="/admin/conversations">
            ← Back to conversations
          </Link>
          <h1 style={{ marginTop: 8 }}>{conversation.title}</h1>
          <p>
            <span className="admin-mono">{conversation.id}</span> ·{' '}
            <span className="admin-badge">{conversation.preferred_language}</span>{' '}
            · Started {formatTimestamp(conversation.created_at)}
          </p>
        </div>

        {me?.role === 'admin' && (
          <button
            className="admin-btn danger"
            disabled={deleting}
            onClick={() => void handleDelete()}
            type="button"
          >
            {deleting ? 'Deleting…' : 'Delete conversation'}
          </button>
        )}
      </header>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <section className="admin-transcript">
        {conversation.messages.length === 0 ? (
          <p className="admin-empty">No messages in this conversation.</p>
        ) : (
          conversation.messages.map((message) => (
            <article className={`admin-msg ${message.role}`} key={message.id}>
              <div className="admin-msg-meta">
                <span>
                  #{message.sequence_no} ·{' '}
                  {message.role === 'assistant' ? 'AI Consultant' : 'Visitor'}
                </span>
                <span className="admin-mono">
                  {formatTimestamp(message.created_at)}
                </span>
              </div>

              <p className="admin-msg-body">{message.content}</p>

              {message.attachment && (
                <div className="admin-attachment-box">
                  <button
                    aria-label={`Inspect ${message.attachment.original_filename}`}
                    onClick={() => setLightbox(message.attachment)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                    }}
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

      {lightbox && (
        <div
          aria-label={lightbox.original_filename}
          aria-modal="true"
          className="lightbox"
          onClick={() => setLightbox(null)}
          role="dialog"
        >
          <button
            aria-label="Close image preview"
            className="admin-btn"
            onClick={() => setLightbox(null)}
            style={{ position: 'absolute', top: 16, right: 16 }}
            type="button"
          >
            Close
          </button>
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

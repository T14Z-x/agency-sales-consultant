export const apiBaseUrl =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

export type AdminRole = 'admin' | 'operator';

export type AdminUser = {
  id: string;
  email: string;
  full_name: string;
  role: AdminRole;
  last_login_at: string | null;
};

export type AdminConversationSummary = {
  id: string;
  title: string;
  status: string;
  preferred_language: string;
  created_at: string;
  message_count: number;
  attachment_count: number;
  last_message_preview: string | null;
};

export type AdminOverview = {
  total_conversations: number;
  total_messages: number;
  total_attachments: number;
  languages: Record<string, number>;
  recent_conversations: AdminConversationSummary[];
};

export type AdminConversationList = {
  items: AdminConversationSummary[];
  total: number;
  limit: number;
  offset: number;
};

export type AdminAttachmentDetail = {
  id: string;
  mime_type: string;
  original_filename: string;
  size_bytes: number;
  url: string;
  visual_summary: string | null;
};

export type AdminMessageDetail = {
  id: string;
  sequence_no: number;
  role: string;
  content: string;
  created_at: string;
  attachment: AdminAttachmentDetail | null;
};

export type AdminConversationDetail = {
  id: string;
  title: string;
  status: string;
  preferred_language: string;
  created_at: string;
  messages: AdminMessageDetail[];
};

export type AuditLogItem = {
  id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export type AuditLogList = {
  items: AuditLogItem[];
  total: number;
  limit: number;
  offset: number;
};

export class AdminApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function adminFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      detail?: string | { message?: string };
    };
    const message =
      typeof body.detail === 'string'
        ? body.detail
        : body.detail?.message ?? `Request failed (${response.status})`;
    throw new AdminApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

import type {
  ApiErrorDetail,
  AssistantMessageResponse,
  AttachmentUploadResponse,
  ConversationResponse,
  LanguagePreference,
} from './types';

export const DEFAULT_VISITOR_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

export class VisitorApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly retryAfter?: string | null;

  constructor(
    status: number,
    message: string,
    options?: { code?: string; retryAfter?: string | null },
  ) {
    super(message);
    this.name = 'VisitorApiError';
    this.status = status;
    this.code = options?.code;
    this.retryAfter = options?.retryAfter;
  }
}

export async function fetchPrivacyPolicy(
  apiBaseUrl: string = DEFAULT_VISITOR_API_BASE_URL,
): Promise<{ policy_version?: string } | null> {
  const response = await fetch(`${apiBaseUrl}/api/privacy/policy`);
  if (!response.ok) {
    return null;
  }
  return (await response.json()) as { policy_version?: string };
}

export async function createVisitorConversation(params: {
  title?: string;
  preferredLanguage: LanguagePreference;
  apiBaseUrl?: string;
}): Promise<ConversationResponse> {
  const {
    title,
    preferredLanguage,
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
  } = params;
  const body = JSON.stringify({
    ...(title !== undefined ? { title } : {}),
    preferred_language: preferredLanguage,
  });

  const postConversation = () =>
    fetch(`${apiBaseUrl}/api/conversations`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

  let response = await postConversation();
  if (response.status === 401) {
    response = await postConversation();
  }
  if (!response.ok) {
    if (response.status === 429) {
      throw new VisitorApiError(429, 'Too many requests', {
        retryAfter: response.headers.get('Retry-After'),
      });
    }
    throw new VisitorApiError(response.status, 'Failed to create conversation');
  }
  return (await response.json()) as ConversationResponse;
}

export async function fetchVisitorConversation(
  conversationId: string,
  apiBaseUrl: string = DEFAULT_VISITOR_API_BASE_URL,
): Promise<ConversationResponse> {
  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}`,
    {
      credentials: 'include',
    },
  );
  if (!response.ok) {
    throw new VisitorApiError(response.status, 'Failed to load conversation');
  }
  return (await response.json()) as ConversationResponse;
}

export async function uploadVisitorAttachment(params: {
  conversationId: string;
  file: File;
  apiBaseUrl?: string;
}): Promise<AttachmentUploadResponse> {
  const {
    conversationId,
    file,
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
  } = params;
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/attachments`,
    {
      method: 'POST',
      body: formData,
      credentials: 'include',
    },
  );
  if (!response.ok) {
    const uploadError: { detail?: string } = await response
      .json()
      .catch(() => ({}));
    throw new VisitorApiError(
      response.status,
      typeof uploadError.detail === 'string' ? uploadError.detail : '',
    );
  }
  return (await response.json()) as AttachmentUploadResponse;
}

export async function sendVisitorMessage(params: {
  conversationId: string;
  clientMessageId: string;
  content: string;
  preferredLanguage: LanguagePreference;
  attachmentId?: string | null;
  apiBaseUrl?: string;
  signal?: AbortSignal;
}): Promise<AssistantMessageResponse> {
  const {
    conversationId,
    clientMessageId,
    content,
    preferredLanguage,
    attachmentId = null,
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
    signal,
  } = params;

  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/messages`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        client_message_id: clientMessageId,
        content,
        preferred_language: preferredLanguage,
        attachment_id: attachmentId,
      }),
    },
  );
  if (!response.ok) {
    const retryAfter = response.headers.get('Retry-After');
    if (response.status === 429) {
      throw new VisitorApiError(429, 'Too many requests', {
        retryAfter,
      });
    }
    const errorBody: { detail?: string | (ApiErrorDetail & { code?: string }) } =
      await response.json().catch(() => ({}));
    if (typeof errorBody.detail === 'object' && errorBody.detail !== null) {
      throw new VisitorApiError(
        response.status,
        errorBody.detail.message ?? '',
        { code: errorBody.detail.code, retryAfter },
      );
    }
    throw new VisitorApiError(
      response.status,
      typeof errorBody.detail === 'string' ? errorBody.detail : '',
      { retryAfter },
    );
  }
  return (await response.json()) as AssistantMessageResponse;
}

export async function submitVisitorHandoff(params: {
  conversationId: string;
  reason?: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  followUpConsent: boolean;
  policyVersion: string;
  apiBaseUrl?: string;
}): Promise<void> {
  const {
    conversationId,
    reason = 'human_requested',
    contactName,
    contactEmail,
    contactPhone,
    followUpConsent,
    policyVersion,
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
  } = params;

  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/handoff`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reason,
        contact_name: contactName,
        contact_email: contactEmail,
        contact_phone: contactPhone,
        follow_up_consent: followUpConsent,
        policy_version: policyVersion,
      }),
    },
  );
  if (!response.ok) {
    throw new VisitorApiError(response.status, 'Failed to submit handoff');
  }
}

export async function updateVisitorConsent(params: {
  conversationId: string;
  state: 'granted' | 'withdrawn';
  policyVersion: string;
  purpose?: string;
  source?: string;
  apiBaseUrl?: string;
}): Promise<void> {
  const {
    conversationId,
    state,
    policyVersion,
    purpose = 'chat_ai_processing',
    source = 'chat_ui',
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
  } = params;

  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/consent`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purpose,
        state,
        policy_version: policyVersion,
        source,
      }),
    },
  );
  if (!response.ok) {
    throw new VisitorApiError(response.status, 'Failed to update consent');
  }
}

export async function exportVisitorConversation(
  conversationId: string,
  apiBaseUrl: string = DEFAULT_VISITOR_API_BASE_URL,
): Promise<unknown> {
  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/export`,
    {
      credentials: 'include',
    },
  );
  if (!response.ok) {
    throw new VisitorApiError(response.status, 'Failed to export conversation');
  }
  return response.json();
}

export async function requestVisitorDataDeletion(
  conversationId: string,
  apiBaseUrl: string = DEFAULT_VISITOR_API_BASE_URL,
): Promise<{ outcome?: string; message?: string }> {
  const response = await fetch(
    `${apiBaseUrl}/api/conversations/${conversationId}/privacy-request`,
    {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_type: 'delete' }),
    },
  );
  if (!response.ok) {
    throw new VisitorApiError(
      response.status,
      'Failed to submit privacy request',
    );
  }
  return (await response.json()) as { outcome?: string; message?: string };
}

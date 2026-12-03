import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VISITOR_API_BASE_URL,
  VisitorApiError,
  createVisitorConversation,
  fetchPrivacyPolicy,
  fetchVisitorConversation,
  sendVisitorMessage,
  submitVisitorHandoff,
  updateVisitorConsent,
  uploadVisitorAttachment,
} from '@/lib/visitor-chat/api';
import { chatCopy } from '@/lib/visitor-chat/copy';
import {
  MAX_IN_PROGRESS_RETRIES,
  parseRetryAfterMs,
  useVisitorChat,
} from '@/lib/visitor-chat/useVisitorChat';

vi.mock('@/lib/visitor-chat/api', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/visitor-chat/api')>();
  return {
    ...actual,
    fetchPrivacyPolicy: vi.fn(),
    createVisitorConversation: vi.fn(),
    fetchVisitorConversation: vi.fn(),
    uploadVisitorAttachment: vi.fn(),
    sendVisitorMessage: vi.fn(),
    submitVisitorHandoff: vi.fn(),
    updateVisitorConsent: vi.fn(),
    exportVisitorConversation: vi.fn(),
    requestVisitorDataDeletion: vi.fn(),
  };
});

const mockedFetchPrivacyPolicy = vi.mocked(fetchPrivacyPolicy);
const mockedCreateConversation = vi.mocked(createVisitorConversation);
const mockedFetchConversation = vi.mocked(fetchVisitorConversation);
const mockedUploadAttachment = vi.mocked(uploadVisitorAttachment);
const mockedSendMessage = vi.mocked(sendVisitorMessage);
const mockedSubmitHandoff = vi.mocked(submitVisitorHandoff);
const mockedUpdateConsent = vi.mocked(updateVisitorConsent);

describe('useVisitorChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchPrivacyPolicy.mockResolvedValue({
      policy_version: 'privacy_policy_v2',
    });
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: vi.fn(() => 'blob:mock-preview'),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('exposes expected initial state and loads privacy policy version', async () => {
    const { result } = renderHook(() => useVisitorChat());

    expect(result.current.conversationId).toBeNull();
    expect(result.current.messages).toEqual([]);
    expect(result.current.input).toBe('');
    expect(result.current.selectedImage).toBeNull();
    expect(result.current.sending).toBe(false);
    expect(result.current.sendStage).toBe('idle');
    expect(result.current.error).toBeNull();
    expect(result.current.languagePreference).toBe('auto');
    expect(result.current.aiConsentWithdrawn).toBe(false);
    expect(result.current.showHandoffForm).toBe(false);
    expect(result.current.handoffSubmitted).toBe(false);

    await waitFor(() => {
      expect(result.current.policyVersion).toBe('privacy_policy_v2');
    });
    expect(mockedFetchPrivacyPolicy).toHaveBeenCalledWith(
      DEFAULT_VISITOR_API_BASE_URL,
    );
  });

  it('creates a conversation on the first message and appends assistant reply', async () => {
    const onConversationUsed = vi.fn();
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-1',
      preferred_language: 'auto',
    });
    mockedSendMessage.mockResolvedValue({
      role: 'assistant',
      content: 'Tell me about your goals.',
      handoff_suggested: true,
    });

    const { result } = renderHook(() =>
      useVisitorChat({ onConversationUsed }),
    );

    act(() => {
      result.current.setInput('Need a website redesign');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(mockedCreateConversation).toHaveBeenCalledTimes(1);
    expect(mockedCreateConversation).toHaveBeenCalledWith({
      title: 'Website consultation',
      preferredLanguage: 'auto',
      apiBaseUrl: DEFAULT_VISITOR_API_BASE_URL,
    });
    expect(onConversationUsed).toHaveBeenCalledWith(
      'conv-1',
      'Need a website redesign',
    );
    expect(mockedSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-1',
        content: 'Need a website redesign',
        preferredLanguage: 'auto',
        attachmentId: null,
        clientMessageId: expect.any(String),
      }),
    );
    expect(result.current.conversationId).toBe('conv-1');
    expect(result.current.input).toBe('');
    expect(result.current.sending).toBe(false);
    expect(result.current.showHandoffForm).toBe(true);
    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[0]).toMatchObject({
      role: 'user',
      content: 'Need a website redesign',
    });
    expect(result.current.messages[1]).toMatchObject({
      role: 'assistant',
      content: 'Tell me about your goals.',
    });
  });

  it('preserves client_message_id when retrying a failed message submission', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-retry',
      preferred_language: 'auto',
    });
    mockedSendMessage
      .mockRejectedValueOnce(new VisitorApiError(500, 'Temporary failure'))
      .mockResolvedValueOnce({
        role: 'assistant',
        content: 'Recovered reply',
      });

    const { result } = renderHook(() => useVisitorChat());

    act(() => {
      result.current.setInput('Hello consultant');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBe('Temporary failure');
    expect(result.current.messages).toEqual([]);
    expect(result.current.input).toBe('Hello consultant');

    const firstClientMessageId =
      mockedSendMessage.mock.calls[0][0].clientMessageId;

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(mockedCreateConversation).toHaveBeenCalledTimes(1);
    expect(mockedSendMessage).toHaveBeenCalledTimes(2);
    expect(mockedSendMessage.mock.calls[1][0].clientMessageId).toBe(
      firstClientMessageId,
    );
    expect(result.current.error).toBeNull();
    expect(result.current.messages).toHaveLength(2);
  });

  it('reuses already uploaded attachment when retrying after send failure', async () => {
    const onImageCleared = vi.fn();
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-att',
      preferred_language: 'auto',
    });
    mockedUploadAttachment.mockResolvedValue({
      id: 'att-1',
      url: '/api/attachments/att-1',
      original_filename: 'brief.png',
    });
    mockedSendMessage
      .mockRejectedValueOnce(new VisitorApiError(500, 'Send failed'))
      .mockResolvedValueOnce({
        role: 'assistant',
        content: 'Got your image.',
      });

    const { result } = renderHook(() => useVisitorChat({ onImageCleared }));
    const file = new File(['png-bytes'], 'brief.png', { type: 'image/png' });

    act(() => {
      expect(result.current.acceptImageFile(file)).toBe(true);
      result.current.setInput('See attached brief');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(mockedUploadAttachment).toHaveBeenCalledTimes(1);
    expect(result.current.selectedImage).not.toBeNull();
    expect(result.current.error).toBe('Send failed');

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(mockedUploadAttachment).toHaveBeenCalledTimes(1);
    expect(mockedSendMessage).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        attachmentId: 'att-1',
      }),
    );
    expect(result.current.selectedImage).toBeNull();
    expect(onImageCleared).toHaveBeenCalled();
    expect(result.current.messages[0].attachment).toEqual({
      id: 'att-1',
      url: `${DEFAULT_VISITOR_API_BASE_URL}/api/attachments/att-1`,
      originalFilename: 'brief.png',
    });
  });

  it('formats HTTP 429 rate limit errors on conversation creation and message send', async () => {
    mockedCreateConversation.mockRejectedValueOnce(
      new VisitorApiError(429, 'Too many requests', { retryAfter: '30' }),
    );

    const { result } = renderHook(() => useVisitorChat());

    act(() => {
      result.current.setInput('Hi');
    });
    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBe(
      'Too many requests. Please wait 30 seconds before trying again.',
    );

    mockedCreateConversation.mockResolvedValueOnce({
      id: 'conv-429',
      preferred_language: 'auto',
    });
    mockedSendMessage.mockRejectedValueOnce(
      new VisitorApiError(429, 'Too many requests', { retryAfter: '15' }),
    );

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBe(
      'You are sending messages too quickly. Please try again in 15 seconds.',
    );
  });

  it('sets aiConsentWithdrawn on 403 ai_consent_withdrawn error', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-consent',
      preferred_language: 'auto',
    });
    mockedSendMessage.mockRejectedValue(
      new VisitorApiError(403, 'AI processing is disabled for this chat.', {
        code: 'ai_consent_withdrawn',
      }),
    );

    const { result } = renderHook(() => useVisitorChat());

    act(() => {
      result.current.setInput('Continue');
    });
    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.aiConsentWithdrawn).toBe(true);
    expect(result.current.error).toBe(
      'AI processing is disabled for this chat.',
    );
  });

  it('loads an existing conversation and handles unavailable 401 conversations', async () => {
    const onConversationUnavailable = vi.fn();
    mockedFetchConversation.mockResolvedValueOnce({
      id: 'conv-existing',
      preferred_language: 'bn',
      messages: [
        {
          id: 'm1',
          role: 'user',
          content: 'হ্যালো',
          attachment: {
            id: 'att-2',
            url: '/api/attachments/att-2',
            original_filename: 'doc.png',
          },
        },
        {
          id: 'm2',
          role: 'assistant',
          content: 'স্বাগতম!',
        },
      ],
    });

    const { result } = renderHook(() =>
      useVisitorChat({ onConversationUnavailable }),
    );

    let loaded = false;
    await act(async () => {
      loaded = await result.current.loadConversation('conv-existing');
    });

    expect(loaded).toBe(true);
    expect(result.current.conversationId).toBe('conv-existing');
    expect(result.current.languagePreference).toBe('bn');
    expect(result.current.messages).toEqual([
      {
        id: 'm1',
        role: 'user',
        content: 'হ্যালো',
        attachment: {
          id: 'att-2',
          url: `${DEFAULT_VISITOR_API_BASE_URL}/api/attachments/att-2`,
          originalFilename: 'doc.png',
        },
      },
      {
        id: 'm2',
        role: 'assistant',
        content: 'স্বাগতম!',
        attachment: undefined,
      },
    ]);

    mockedFetchConversation.mockRejectedValueOnce(
      new VisitorApiError(401, 'Unauthorized'),
    );

    await act(async () => {
      loaded = await result.current.loadConversation('conv-expired');
    });

    expect(loaded).toBe(false);
    expect(onConversationUnavailable).toHaveBeenCalledWith('conv-expired');
    expect(result.current.error).toBeTruthy();
  });

  it('updates AI consent and submits human handoff', async () => {
    mockedFetchConversation.mockResolvedValue({
      id: 'conv-ops',
      preferred_language: 'en',
      messages: [],
    });
    mockedUpdateConsent.mockResolvedValue();
    mockedSubmitHandoff.mockResolvedValue();

    const { result } = renderHook(() => useVisitorChat());

    await act(async () => {
      await result.current.loadConversation('conv-ops');
    });

    await act(async () => {
      await result.current.toggleAiConsent('withdrawn');
    });
    expect(mockedUpdateConsent).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-ops',
        state: 'withdrawn',
        purpose: 'chat_ai_processing',
        source: 'chat_ui',
      }),
    );
    expect(result.current.aiConsentWithdrawn).toBe(true);
    expect(result.current.privacyNoticeMsg).toContain('disabled');

    await act(async () => {
      await result.current.toggleAiConsent('granted');
    });
    expect(result.current.aiConsentWithdrawn).toBe(false);

    act(() => {
      result.current.setShowHandoffForm(true);
      result.current.setHandoffName('Alice');
      result.current.setHandoffEmail('alice@example.com');
      result.current.setHandoffConsent(true);
    });

    await act(async () => {
      await result.current.submitHandoff();
    });

    expect(mockedSubmitHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-ops',
        reason: 'human_requested',
        contactName: 'Alice',
        contactEmail: 'alice@example.com',
        contactPhone: null,
        followUpConsent: true,
      }),
    );
    expect(result.current.handoffSubmitted).toBe(true);
    expect(result.current.showHandoffForm).toBe(false);
  });

  it('retries 409 message_in_progress using Retry-After, preserves client_message_id, shows waiting copy, and avoids duplicate messages', async () => {
    vi.useFakeTimers();
    try {
      mockedCreateConversation.mockResolvedValue({
        id: 'conv-409-ok',
        preferred_language: 'en',
      });
      mockedSendMessage
        .mockRejectedValueOnce(
          new VisitorApiError(
            409,
            'Your message is already being processed.',
            { code: 'message_in_progress', retryAfter: '5' },
          ),
        )
        .mockResolvedValueOnce({
          id: 'asst-replay-1',
          role: 'assistant',
          content: 'Completed replayed reply.',
        });

      const { result } = renderHook(() => useVisitorChat());

      act(() => {
        result.current.setInput('Need an e-commerce store');
      });

      let submitPromise: Promise<void>;
      act(() => {
        submitPromise = result.current.submitMessage();
      });

      // Wait for first attempt to reject and schedule the 5s retry timer.
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockedSendMessage).toHaveBeenCalledTimes(1);
      expect(result.current.sending).toBe(true);
      expect(result.current.statusText).toBe(
        chatCopy.en.statusWaitingInProgress,
      );
      expect(result.current.messages).toHaveLength(1);
      expect(result.current.messages[0].role).toBe('user');

      // Advancing 4s must NOT trigger retry yet (Retry-After: 5).
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(mockedSendMessage).toHaveBeenCalledTimes(1);

      // Advancing the final 1s triggers the retry with the exact same client_message_id.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
        await submitPromise!;
      });

      expect(mockedSendMessage).toHaveBeenCalledTimes(2);
      expect(mockedSendMessage.mock.calls[1][0].clientMessageId).toBe(
        mockedSendMessage.mock.calls[0][0].clientMessageId,
      );
      expect(result.current.sending).toBe(false);
      expect(result.current.error).toBeNull();
      expect(result.current.messages).toHaveLength(2);
      expect(result.current.messages[0]).toMatchObject({
        role: 'user',
        content: 'Need an e-commerce store',
      });
      expect(result.current.messages[1]).toEqual({
        id: 'asst-replay-1',
        role: 'assistant',
        content: 'Completed replayed reply.',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates replayed assistant reply if already present in messages', async () => {
    mockedFetchConversation.mockResolvedValue({
      id: 'conv-dedupe',
      preferred_language: 'en',
      messages: [
        { id: 'asst-existing', role: 'assistant', content: 'Already shown.' },
      ],
    });
    mockedSendMessage.mockResolvedValue({
      id: 'asst-existing',
      role: 'assistant',
      content: 'Already shown.',
    });

    const { result } = renderHook(() => useVisitorChat());
    await act(async () => {
      await result.current.loadConversation('conv-dedupe');
    });

    act(() => {
      result.current.setInput('Retry turn');
    });
    await act(async () => {
      await result.current.submitMessage();
    });

    const assistantMsgs = result.current.messages.filter(
      (m) => m.role === 'assistant',
    );
    expect(assistantMsgs).toHaveLength(1);
    expect(assistantMsgs[0].id).toBe('asst-existing');
  });

  it('stops retrying 409 message_in_progress after MAX_IN_PROGRESS_RETRIES and preserves client_message_id', async () => {
    vi.useFakeTimers();
    try {
      mockedCreateConversation.mockResolvedValue({
        id: 'conv-409-bounded',
        preferred_language: 'en',
      });
      mockedSendMessage.mockRejectedValue(
        new VisitorApiError(409, 'Still processing your message.', {
          code: 'message_in_progress',
          retryAfter: '2',
        }),
      );

      const { result } = renderHook(() => useVisitorChat());
      act(() => {
        result.current.setInput('Still busy');
      });

      let submitPromise: Promise<void>;
      act(() => {
        submitPromise = result.current.submitMessage();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000 * (MAX_IN_PROGRESS_RETRIES + 2));
        await submitPromise!;
      });

      expect(mockedSendMessage).toHaveBeenCalledTimes(
        MAX_IN_PROGRESS_RETRIES + 1,
      );
      const firstId = mockedSendMessage.mock.calls[0][0].clientMessageId;
      for (const call of mockedSendMessage.mock.calls) {
        expect(call[0].clientMessageId).toBe(firstId);
      }
      expect(result.current.sending).toBe(false);
      expect(result.current.messages).toEqual([]);
      expect(result.current.error).toBe('Still processing your message.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not retry unrelated 409 or permanent 401/403/422/503 errors', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-no-retry',
      preferred_language: 'en',
    });

    const nonRetryableErrors = [
      new VisitorApiError(409, 'Duplicate client message ID'),
      new VisitorApiError(409, 'Superseded attempt', {
        code: 'message_superseded',
      }),
      new VisitorApiError(401, 'Session expired'),
      new VisitorApiError(403, 'AI consent withdrawn', {
        code: 'ai_consent_withdrawn',
      }),
      new VisitorApiError(422, 'Validation failed'),
      new VisitorApiError(503, 'AI spending cap reached'),
    ];

    const { result } = renderHook(() => useVisitorChat());
    for (const apiErr of nonRetryableErrors) {
      mockedSendMessage.mockClear();
      mockedSendMessage.mockRejectedValueOnce(apiErr);

      act(() => {
        result.current.setInput(`Message for ${apiErr.status}`);
      });
      await act(async () => {
        await result.current.submitMessage();
      });

      expect(mockedSendMessage).toHaveBeenCalledTimes(1);
      expect(result.current.error).toBe(apiErr.message);
      expect(result.current.sending).toBe(false);
    }
  });

  it('cleans up pending retry timer on unmount and on conversation switch', async () => {
    vi.useFakeTimers();
    try {
      mockedCreateConversation.mockResolvedValue({
        id: 'conv-cleanup-1',
        preferred_language: 'en',
      });
      mockedSendMessage.mockRejectedValue(
        new VisitorApiError(409, 'Processing', {
          code: 'message_in_progress',
          retryAfter: '3',
        }),
      );

      // 1) Unmount cancels scheduled retry timer.
      const { result: r1, unmount } = renderHook(() => useVisitorChat());
      act(() => {
        r1.current.setInput('Will unmount');
      });
      act(() => {
        void r1.current.submitMessage();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockedSendMessage).toHaveBeenCalledTimes(1);

      unmount();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(mockedSendMessage).toHaveBeenCalledTimes(1);

      // 2) Switching conversation cancels scheduled retry timer and resets state.
      mockedSendMessage.mockClear();
      mockedFetchConversation.mockResolvedValue({
        id: 'conv-other',
        preferred_language: 'en',
        messages: [{ id: 'm-other', role: 'assistant', content: 'Other chat' }],
      });

      const { result: r2 } = renderHook(() => useVisitorChat());
      act(() => {
        r2.current.setInput('Will switch conversation');
      });
      act(() => {
        void r2.current.submitMessage();
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockedSendMessage).toHaveBeenCalledTimes(1);

      await act(async () => {
        await r2.current.loadConversation('conv-other');
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(mockedSendMessage).toHaveBeenCalledTimes(1);
      expect(r2.current.conversationId).toBe('conv-other');
      expect(r2.current.sending).toBe(false);
      expect(r2.current.messages).toEqual([
        {
          id: 'm-other',
          role: 'assistant',
          content: 'Other chat',
          attachment: undefined,
        },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('parses Retry-After seconds safely with sensible bounds and default', () => {
    expect(parseRetryAfterMs('3')).toBe(3000);
    expect(parseRetryAfterMs('0.2')).toBe(1000);
    expect(parseRetryAfterMs('60')).toBe(15000);
    expect(parseRetryAfterMs(null)).toBe(3000);
    expect(parseRetryAfterMs('invalid')).toBe(3000);
  });

  it('sendVisitorMessage preserves Retry-After and code on HTTP 409 message_in_progress', async () => {
    const actualApi = await vi.importActual<
      typeof import('@/lib/visitor-chat/api')
    >('@/lib/visitor-chat/api');
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: {
            code: 'message_in_progress',
            message: 'Your message is already being processed.',
          },
        }),
        {
          status: 409,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '3',
          },
        },
      ),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const controller = new AbortController();
    await expect(
      actualApi.sendVisitorMessage({
        conversationId: 'conv-api-409',
        clientMessageId: 'cid-409',
        content: 'Hello',
        preferredLanguage: 'en',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'message_in_progress',
      retryAfter: '3',
      message: 'Your message is already being processed.',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/conversations/conv-api-409/messages'),
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('maps network failures to localized EN and BN messages while preserving input and client_message_id for retry', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-net-1',
      title: 'Website consultation',
      status: 'active',
      preferred_language: 'en',
      messages: [],
    });
    mockedSendMessage
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        id: 'assistant-net-1',
        role: 'assistant',
        content: 'We are back online—happy to help!',
        created_at: '2026-04-01T00:00:02Z',
        handoff_suggested: false,
      });

    const { result } = renderHook(() => useVisitorChat());
    await waitFor(() => expect(mockedFetchPrivacyPolicy).toHaveBeenCalled());

    act(() => {
      result.current.setInput('Need an e-commerce store');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBe(chatCopy.en.networkError);
    expect(result.current.error).not.toContain('Failed to fetch');
    expect(result.current.input).toBe('Need an e-commerce store');

    const firstClientMessageId =
      mockedSendMessage.mock.calls[0]?.[0].clientMessageId;
    expect(firstClientMessageId).toBeTruthy();

    // Retry should reuse the same client_message_id and succeed.
    await act(async () => {
      await result.current.submitMessage();
    });

    expect(mockedSendMessage.mock.calls[1]?.[0].clientMessageId).toBe(
      firstClientMessageId,
    );
    expect(result.current.error).toBeNull();
    expect(result.current.input).toBe('');
    expect(result.current.messages).toHaveLength(2);

    // Bangla network error localization.
    mockedSendMessage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    act(() => {
      result.current.setLanguagePreference('bn');
      result.current.setInput('আমাদের ওয়েবসাইট দরকার');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBe(chatCopy.bn.networkError);
    expect(result.current.input).toBe('আমাদের ওয়েবসাইট দরকার');
  });

  it('allows sending follow-up messages after handoff submission without reopening handoff form', async () => {
    mockedCreateConversation.mockResolvedValue({
      id: 'conv-post-handoff',
      title: 'Website consultation',
      status: 'active',
      preferred_language: 'en',
      messages: [],
    });
    mockedSubmitHandoff.mockResolvedValue({
      id: 'ho-post-1',
      conversation_id: 'conv-post-handoff',
      reason: 'human_requested',
      status: 'pending',
    });
    mockedSendMessage.mockResolvedValue({
      id: 'assistant-post-1',
      role: 'assistant',
      content: 'Your details are with our team. Anything else I can clarify?',
      created_at: '2026-04-01T00:00:05Z',
      handoff_suggested: true,
    });

    const { result } = renderHook(() => useVisitorChat());
    await waitFor(() => expect(mockedFetchPrivacyPolicy).toHaveBeenCalled());

    await act(async () => {
      await result.current.openHandoffConversation();
    });

    act(() => {
      result.current.setHandoffName('Nadia');
      result.current.setHandoffEmail('nadia@example.com');
      result.current.setHandoffConsent(true);
    });

    await act(async () => {
      await result.current.submitHandoff();
    });

    expect(result.current.handoffSubmitted).toBe(true);
    expect(result.current.showHandoffForm).toBe(false);

    act(() => {
      result.current.setInput('Can you also share typical website timelines?');
    });

    await act(async () => {
      await result.current.submitMessage();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.showHandoffForm).toBe(false);
    expect(result.current.messages.at(-1)?.content).toBe(
      'Your details are with our team. Anything else I can clarify?',
    );
  });
});

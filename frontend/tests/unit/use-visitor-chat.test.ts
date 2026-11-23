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
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';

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
});

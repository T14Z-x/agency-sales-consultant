import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FloatingChatWidget,
  WIDGET_CONVERSATION_STORAGE_KEY,
} from '@/components/visitor-chat/FloatingChatWidget';
import { chatCopy } from '@/lib/visitor-chat/copy';
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';

vi.mock('@/lib/visitor-chat/useVisitorChat', () => ({
  useVisitorChat: vi.fn(),
}));

const mockedUseVisitorChat = vi.mocked(useVisitorChat);

function buildHookReturn(
  overrides: Partial<ReturnType<typeof useVisitorChat>> = {},
): ReturnType<typeof useVisitorChat> {
  return {
    languagePreference: 'auto',
    setLanguagePreference: vi.fn(),
    conversationId: null,
    messages: [],
    input: '',
    setInput: vi.fn(),
    selectedImage: null,
    sending: false,
    sendStage: 'idle',
    sendingWithImage: false,
    scanningLocalImage: false,
    statusText: 'Thinking...',
    error: null,
    setError: vi.fn(),
    interfaceLanguage: 'en',
    copy: chatCopy.en,
    canSend: false,
    showHandoffForm: false,
    setShowHandoffForm: vi.fn(),
    handoffSubmitted: false,
    handoffName: '',
    setHandoffName: vi.fn(),
    handoffEmail: '',
    setHandoffEmail: vi.fn(),
    handoffPhone: '',
    setHandoffPhone: vi.fn(),
    handoffConsent: false,
    setHandoffConsent: vi.fn(),
    handoffSaving: false,
    policyVersion: 'privacy_policy_v1',
    privacyNoticeMsg: null,
    privacyBusy: false,
    aiConsentWithdrawn: false,
    clearSelectedImage: vi.fn(),
    clearPendingMessageId: vi.fn(),
    startNewChat: vi.fn(() => true),
    acceptImageFile: vi.fn(() => true),
    loadConversation: vi.fn(async () => true),
    openHandoffConversation: vi.fn(async () => true),
    submitMessage: vi.fn(async () => undefined),
    submitHandoff: vi.fn(async () => undefined),
    toggleAiConsent: vi.fn(async () => undefined),
    exportConversationData: vi.fn(async () => null),
    deleteConversationData: vi.fn(async () => null),
    ...overrides,
  };
}

describe('FloatingChatWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    mockedUseVisitorChat.mockReturnValue(buildHookReturn());
  });

  it('toggles panel open and closed from accessible launcher and Escape key', () => {
    render(<FloatingChatWidget />);

    const launcher = screen.getByRole('button', { name: 'Chat with AI' });
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
    const controlsId = launcher.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(launcher);

    expect(launcher).toHaveAttribute('aria-expanded', 'true');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('id', controlsId);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(launcher).toHaveAttribute('aria-expanded', 'false');
  });

  it('wires message submission through useVisitorChat', () => {
    const submitMessage = vi.fn(async () => undefined);
    const setInput = vi.fn();
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        input: 'We need a brand refresh',
        canSend: true,
        setInput,
        submitMessage,
      }),
    );

    render(<FloatingChatWidget defaultOpen />);

    const sendButton = screen.getByRole('button', { name: chatCopy.en.send });
    fireEvent.click(sendButton);
    expect(submitMessage).toHaveBeenCalledTimes(1);
  });

  it('exposes human handoff trigger and renders HandoffCard inside MessageList', () => {
    const openHandoffConversation = vi.fn(async () => true);
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        conversationId: 'conv-1',
        messages: [{ id: 'm1', role: 'assistant', content: 'How can I help?' }],
        showHandoffForm: true,
        openHandoffConversation,
      }),
    );

    render(<FloatingChatWidget defaultOpen />);

    const handoffBtn = screen.getByRole('button', {
      name: chatCopy.en.talkToTeam,
    });
    fireEvent.click(handoffBtn);
    expect(openHandoffConversation).toHaveBeenCalledTimes(1);
    expect(screen.getByText(chatCopy.en.handoffTitle)).toBeInTheDocument();
  });

  it('keeps privacy notice and consent/export/delete controls accessible', () => {
    const toggleAiConsent = vi.fn(async () => undefined);
    const deleteConversationData = vi.fn(async () => null);
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        conversationId: 'conv-2',
        policyVersion: 'privacy_policy_v2',
        toggleAiConsent,
        deleteConversationData,
      }),
    );

    render(<FloatingChatWidget defaultOpen />);

    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));

    expect(screen.getByText('AI & Privacy Notice')).toBeInTheDocument();
    expect(screen.getByText('Policy version: privacy_policy_v2')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Export chat' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Pause AI' }));
    expect(toggleAiConsent).toHaveBeenCalledWith('withdrawn');

    fireEvent.click(screen.getByRole('button', { name: 'Delete data' }));
    expect(deleteConversationData).toHaveBeenCalledTimes(1);
  });

  it('displays the 409 message_in_progress waiting status consistently in the widget', () => {
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        conversationId: 'conv-wait',
        messages: [
          { id: 'u1', role: 'user', content: 'Need a SaaS dashboard' },
        ],
        sending: true,
        sendStage: 'working',
        statusText: chatCopy.en.statusWaitingInProgress,
      }),
    );

    render(<FloatingChatWidget defaultOpen />);

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(chatCopy.en.statusWaitingInProgress);
  });

  it('renders Design #2 invitation bubble, Online status, Minimize control, and 3 quick-action cards', () => {
    const setInput = vi.fn();
    const openHandoffConversation = vi.fn(async () => true);
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        setInput,
        openHandoffConversation,
      }),
    );

    render(<FloatingChatWidget />);

    // Invitation bubble opens the chat panel
    const invite = screen.getByRole('button', { name: "Need help? Let's chat!" });
    fireEvent.click(invite);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('AI Sales Consultant')).toBeInTheDocument();
    expect(screen.getByText('Online now')).toBeInTheDocument();
    expect(
      screen.getByText(
        "Hey there! I'm here to help you find the right solution for your business.",
      ),
    ).toBeInTheDocument();

    // Quick-action cards: Our Services & Pricing prefill composer; Get a Quote opens handoff
    fireEvent.click(screen.getByRole('button', { name: 'Our Services' }));
    expect(setInput).toHaveBeenCalledWith(
      expect.stringContaining('What services does your agency offer'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pricing' }));
    expect(setInput).toHaveBeenCalledWith(
      expect.stringContaining('pricing and project engagement model'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Get a Quote' }));
    expect(openHandoffConversation).toHaveBeenCalledTimes(1);

    // Minimize closes the panel cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Minimize chat' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders Bangla invitation bubble, online status, and quick actions when interfaceLanguage is bn', () => {
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        interfaceLanguage: 'bn',
        copy: chatCopy.bn,
      }),
    );

    render(<FloatingChatWidget />);

    fireEvent.click(
      screen.getByRole('button', { name: 'সাহায্য লাগবে? চ্যাট করুন!' }),
    );
    expect(screen.getByText('এখন অনলাইন')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'আমাদের সার্ভিস' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'প্রাইসিং' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'কোটেশন নিন' }),
    ).toBeInTheDocument();
  });

  it('restores saved conversationId from sessionStorage on mount without storing auth tokens', () => {
    window.sessionStorage.setItem(WIDGET_CONVERSATION_STORAGE_KEY, 'conv-saved-42');
    const loadConversation = vi.fn(async () => true);
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({ loadConversation }),
    );

    render(<FloatingChatWidget defaultOpen />);

    expect(loadConversation).toHaveBeenCalledTimes(1);
    expect(loadConversation).toHaveBeenCalledWith('conv-saved-42');

    // Verify callbacks persist only the opaque conversationId and clear on 401/404 unavailable.
    const hookOptions = mockedUseVisitorChat.mock.calls[0]?.[0];
    hookOptions?.onConversationUsed?.('conv-new-99', 'Hello');
    expect(window.sessionStorage.getItem(WIDGET_CONVERSATION_STORAGE_KEY)).toBe(
      'conv-new-99',
    );
    expect(window.sessionStorage.length).toBe(1);

    hookOptions?.onConversationUnavailable?.('conv-new-99');
    expect(
      window.sessionStorage.getItem(WIDGET_CONVERSATION_STORAGE_KEY),
    ).toBeNull();
  });

  it('clears stored widget conversationId on New chat and after data deletion', async () => {
    window.sessionStorage.setItem(WIDGET_CONVERSATION_STORAGE_KEY, 'conv-active-7');
    const startNewChat = vi.fn(() => true);
    const deleteConversationData = vi.fn(async () => 'conv-active-7');
    mockedUseVisitorChat.mockReturnValue(
      buildHookReturn({
        conversationId: 'conv-active-7',
        startNewChat,
        deleteConversationData,
      }),
    );

    render(<FloatingChatWidget defaultOpen />);

    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(startNewChat).toHaveBeenCalledTimes(1);
    expect(
      window.sessionStorage.getItem(WIDGET_CONVERSATION_STORAGE_KEY),
    ).toBeNull();

    // Re-seed storage and test privacy data deletion clearing.
    window.sessionStorage.setItem(WIDGET_CONVERSATION_STORAGE_KEY, 'conv-active-7');
    fireEvent.click(screen.getByRole('button', { name: 'Privacy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete data' }));
    expect(deleteConversationData).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(
        window.sessionStorage.getItem(WIDGET_CONVERSATION_STORAGE_KEY),
      ).toBeNull();
    });
  });
});

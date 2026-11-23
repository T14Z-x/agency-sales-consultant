import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { HandoffCardProps } from '@/components/visitor-chat/HandoffCard';
import {
  MessageList,
  type MessageListProps,
} from '@/components/visitor-chat/MessageList';
import type { ChatMessage } from '@/lib/visitor-chat/types';

function buildHandoffProps(
  overrides: Partial<HandoffCardProps> = {},
): HandoffCardProps {
  return {
    showForm: false,
    submitted: false,
    hasConversation: true,
    interfaceLanguage: 'en',
    title: 'Connect with our team',
    subtitle: 'Leave your contact info.',
    name: '',
    email: '',
    phone: '',
    consent: false,
    saving: false,
    onNameChange: vi.fn(),
    onEmailChange: vi.fn(),
    onPhoneChange: vi.fn(),
    onConsentChange: vi.fn(),
    onSubmit: vi.fn((e) => e.preventDefault()),
    onDismiss: vi.fn(),
    ...overrides,
  };
}

function buildProps(overrides: Partial<MessageListProps> = {}): MessageListProps {
  return {
    messages: [],
    sending: false,
    scanningLocalImage: false,
    statusText: 'Thinking...',
    interfaceLanguage: 'en',
    conversationsLabel: 'Conversations',
    assistantLabel: 'AI Consultant',
    userLabel: 'You',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    copiedId: null,
    onCopyMessage: vi.fn(),
    onOpenAttachment: vi.fn(),
    aiConsentWithdrawn: false,
    privacyBusy: false,
    onEnableAi: vi.fn(),
    handoff: buildHandoffProps(),
    ...overrides,
  };
}

describe('MessageList', () => {
  it('renders user and formatted assistant messages with copy action', () => {
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Need **branding** help' },
      { id: 'a1', role: 'assistant', content: 'We offer **Brand Strategy**.' },
    ];
    const onCopyMessage = vi.fn();

    const { container } = render(
      <MessageList {...buildProps({ messages, onCopyMessage })} />,
    );

    expect(
      screen.getByRole('region', { name: 'Conversations' }),
    ).toHaveClass('thread');
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('AI Consultant')).toBeInTheDocument();

    // User messages stay plain text; assistant messages use FormattedMessage.
    expect(screen.getByText('Need **branding** help')).toHaveClass(
      'message-text',
    );
    expect(screen.getByText('Brand Strategy').tagName).toBe('STRONG');
    expect(container.querySelector('.message-markdown')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(onCopyMessage).toHaveBeenCalledWith(messages[1]);
  });

  it('renders Copied label when copiedId matches assistant message', () => {
    const messages: ChatMessage[] = [
      { id: 'a1', role: 'assistant', content: 'Hello!' },
    ];
    render(<MessageList {...buildProps({ messages, copiedId: 'a1' })} />);

    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('renders attachment thumbnail with scanning state and invokes onOpenAttachment', () => {
    const attachment = {
      id: 'local-preview',
      url: 'blob:preview',
      originalFilename: 'mockup.png',
    };
    const messages: ChatMessage[] = [
      { id: 'u1', role: 'user', content: 'Check this', attachment },
    ];
    const onOpenAttachment = vi.fn();

    render(
      <MessageList
        {...buildProps({
          messages,
          scanningLocalImage: true,
          onOpenAttachment,
        })}
      />,
    );

    const img = screen.getByAltText('mockup.png');
    expect(img).toHaveAttribute('src', 'blob:preview');
    const button = img.closest('button');
    expect(button).toHaveClass('message-image', 'is-scanning');

    fireEvent.click(button!);
    expect(onOpenAttachment).toHaveBeenCalledWith(attachment);
  });

  it('renders working status indicator while sending', () => {
    render(
      <MessageList
        {...buildProps({ sending: true, statusText: 'Reviewing brief...' })}
      />,
    );

    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('Reviewing brief...')).toBeInTheDocument();
  });

  it('renders HandoffCard when handoff form is visible', () => {
    render(
      <MessageList
        {...buildProps({
          handoff: buildHandoffProps({ showForm: true }),
        })}
      />,
    );

    expect(screen.getByText('Connect with our team')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Your name')).toBeInTheDocument();
  });

  it('renders AI consent withdrawn banner and triggers onEnableAi', () => {
    const onEnableAi = vi.fn();
    render(
      <MessageList
        {...buildProps({
          aiConsentWithdrawn: true,
          onEnableAi,
        })}
      />,
    );

    expect(
      screen.getByText(/AI processing is disabled because consent was withdrawn/i),
    ).toBeInTheDocument();
    const button = screen.getByRole('button', {
      name: 'Re-enable AI processing',
    });
    fireEvent.click(button);
    expect(onEnableAi).toHaveBeenCalledTimes(1);
  });
});

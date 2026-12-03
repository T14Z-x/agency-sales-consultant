import type { ReactNode, RefObject } from 'react';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import { FormattedMessage } from '@/components/visitor-chat/FormattedMessage';
import {
  HandoffCard,
  type HandoffCardProps,
} from '@/components/visitor-chat/HandoffCard';
import type {
  ChatMessage,
  InterfaceLanguage,
  MessageAttachment,
} from '@/lib/visitor-chat/types';

export interface MessageListProps {
  messages: ChatMessage[];
  sending: boolean;
  scanningLocalImage: boolean;
  statusText: string;
  interfaceLanguage: InterfaceLanguage;
  conversationsLabel: string;
  assistantLabel: string;
  assistantAvatar?: ReactNode;
  userLabel: string;
  copyLabel: string;
  copiedLabel: string;
  copiedId: string | null;
  onCopyMessage?: (message: ChatMessage) => void;
  onOpenAttachment?: (attachment: MessageAttachment) => void;
  aiConsentWithdrawn: boolean;
  privacyBusy: boolean;
  onEnableAi: () => void;
  handoff: HandoffCardProps;
  messagesEndRef?: RefObject<HTMLDivElement>;
}

export function MessageList({
  messages,
  sending,
  scanningLocalImage,
  statusText,
  interfaceLanguage,
  conversationsLabel,
  assistantLabel,
  assistantAvatar,
  userLabel,
  copyLabel,
  copiedLabel,
  copiedId,
  onCopyMessage,
  onOpenAttachment,
  aiConsentWithdrawn,
  privacyBusy,
  onEnableAi,
  handoff,
  messagesEndRef,
}: MessageListProps) {
  return (
    <section aria-label={conversationsLabel} className="thread">
      {messages.map((message) => (
        <article className={`message ${message.role}`} key={message.id}>
          {message.role === 'assistant' && (
            <span aria-hidden="true" className="avatar">
              {assistantAvatar ?? 'A'}
            </span>
          )}
          <div className="message-body">
            <div className="message-meta">
              <span className="message-role">
                {message.role === 'assistant' ? assistantLabel : userLabel}
              </span>
            </div>
            {message.attachment && (
              <button
                aria-label={`Inspect ${message.attachment.originalFilename}`}
                className={`message-image${
                  scanningLocalImage &&
                  message.attachment.id === 'local-preview'
                    ? ' is-scanning'
                    : ''
                }`}
                onClick={() =>
                  message.attachment && onOpenAttachment?.(message.attachment)
                }
                type="button"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  alt={message.attachment.originalFilename}
                  src={message.attachment.url}
                />
                <span aria-hidden="true" className="scan-line" />
              </button>
            )}
            {message.role === 'assistant' ? (
              <div className="message-surface">
                <FormattedMessage content={message.content} />
              </div>
            ) : (
              <p className="message-text">{message.content}</p>
            )}
            {message.role === 'assistant' && (
              <button
                className="copy-button"
                onClick={() => onCopyMessage?.(message)}
                type="button"
              >
                <ChatIcon
                  name={copiedId === message.id ? 'check' : 'copy'}
                  size={14}
                />
                <span>{copiedId === message.id ? copiedLabel : copyLabel}</span>
              </button>
            )}
          </div>
        </article>
      ))}

      {sending && (
        <article aria-live="polite" className="message assistant" role="status">
          <span aria-hidden="true" className="avatar is-working">
            {assistantAvatar ?? 'A'}
          </span>
          <div className="message-body">
            <div className="message-meta">
              <span className="message-role">{assistantLabel}</span>
            </div>
            <div className="working">
              <span aria-hidden="true" className="dots">
                <i />
                <i />
                <i />
              </span>
              <span className="working-text" key={statusText}>
                {statusText}
              </span>
            </div>
          </div>
        </article>
      )}

      <HandoffCard {...handoff} />

      {aiConsentWithdrawn && (
        <div className="privacy-banner" role="status">
          <span>
            {interfaceLanguage === 'bn'
              ? 'আপনি AI প্রক্রিয়াকরণ বন্ধ করেছেন। চালিয়ে যেতে পুনরায় সম্মতি দিন অথবা আমাদের টিমের সাথে যোগাযোগ করুন।'
              : 'AI processing is disabled because consent was withdrawn. Re-enable AI processing to continue chatting or contact our team.'}
          </span>
          <button
            className="privacy-link"
            disabled={privacyBusy}
            onClick={onEnableAi}
            type="button"
          >
            {interfaceLanguage === 'bn'
              ? 'AI পুনরায় চালু করুন'
              : 'Re-enable AI processing'}
          </button>
        </div>
      )}
      <div ref={messagesEndRef} />
    </section>
  );
}

'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { AssistantAvatar } from '@/components/visitor-chat/AssistantAvatar';
import { ChatComposer } from '@/components/visitor-chat/ChatComposer';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import { MessageList } from '@/components/visitor-chat/MessageList';
import { DEFAULT_VISITOR_API_BASE_URL } from '@/lib/visitor-chat/api';
import type { ChatMessage, MessageAttachment } from '@/lib/visitor-chat/types';
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';
import styles from './FloatingChatWidget.module.css';

export const WIDGET_CONVERSATION_STORAGE_KEY = 'ai_sales_widget_conversation_id';

function readWidgetConversationId(): string | null {
  try {
    const value = window.sessionStorage.getItem(WIDGET_CONVERSATION_STORAGE_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

function saveWidgetConversationId(id: string): void {
  try {
    window.sessionStorage.setItem(WIDGET_CONVERSATION_STORAGE_KEY, id);
  } catch {
    // Ignore storage errors in restricted or private browsing contexts.
  }
}

function clearWidgetConversationId(): void {
  try {
    window.sessionStorage.removeItem(WIDGET_CONVERSATION_STORAGE_KEY);
  } catch {
    // Ignore storage errors in restricted or private browsing contexts.
  }
}

export interface FloatingChatWidgetProps {
  apiBaseUrl?: string;
  defaultOpen?: boolean;
}

export function FloatingChatWidget({
  apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
  defaultOpen = false,
}: FloatingChatWidgetProps) {
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [showPrivacyPanel, setShowPrivacyPanel] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [previewAttachment, setPreviewAttachment] =
    useState<MessageAttachment | null>(null);

  const launcherRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);

  const {
    languagePreference,
    setLanguagePreference,
    conversationId,
    messages,
    input,
    setInput,
    selectedImage,
    sending,
    scanningLocalImage,
    statusText,
    error,
    interfaceLanguage,
    copy,
    canSend,
    showHandoffForm,
    setShowHandoffForm,
    handoffSubmitted,
    handoffName,
    setHandoffName,
    handoffEmail,
    setHandoffEmail,
    handoffPhone,
    setHandoffPhone,
    handoffConsent,
    setHandoffConsent,
    handoffSaving,
    policyVersion,
    privacyNoticeMsg,
    privacyBusy,
    aiConsentWithdrawn,
    clearSelectedImage,
    clearPendingMessageId,
    startNewChat,
    acceptImageFile,
    loadConversation,
    openHandoffConversation,
    submitMessage,
    submitHandoff,
    toggleAiConsent,
    exportConversationData,
    deleteConversationData,
  } = useVisitorChat({
    apiBaseUrl,
    onConversationUsed: (id) => {
      saveWidgetConversationId(id);
    },
    onConversationUnavailable: () => {
      clearWidgetConversationId();
    },
    onImageCleared: () => {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
  });

  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const savedId = readWidgetConversationId();
    if (savedId && !conversationId) {
      void loadConversation(savedId);
    }
  }, [conversationId, loadConversation]);

  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        if (previewAttachment) {
          setPreviewAttachment(null);
          return;
        }
        if (showPrivacyPanel) {
          setShowPrivacyPanel(false);
          return;
        }
        setIsOpen(false);
        launcherRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, previewAttachment, showPrivacyPanel]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = window.setTimeout(() => setCopiedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  useEffect(() => {
    if (isOpen && (messages.length > 0 || sending)) {
      messagesEndRef.current?.scrollIntoView?.({
        block: 'end',
        behavior: 'smooth',
      });
    }
  }, [isOpen, messages, sending, statusText]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 128)}px`;
  }, [input, isOpen]);

  function closePanel() {
    setIsOpen(false);
    launcherRef.current?.focus();
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && acceptImageFile(file)) {
      textareaRef.current?.focus();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (sending) return;
    const imageItem = Array.from(event.clipboardData.items).find(
      (item) => item.kind === 'file' && item.type.startsWith('image/'),
    );
    const file = imageItem?.getAsFile();
    if (file) {
      event.preventDefault();
      if (acceptImageFile(file)) {
        textareaRef.current?.focus();
      }
    }
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      void submitMessage();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage();
  }

  function handleHandoffSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitHandoff();
  }

  function prefillPrompt(promptText: string) {
    if (sending) return;
    clearPendingMessageId();
    setInput(promptText);
    textareaRef.current?.focus();
  }

  async function copyReply(message: ChatMessage) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
    } catch {
      setCopiedId(null);
    }
  }

  async function handleExportChat() {
    const exported = await exportConversationData();
    if (!exported) return;
    const blob = new Blob([JSON.stringify(exported.data, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `consultation-${exported.conversationId}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const isBn = interfaceLanguage === 'bn';

  const launcherLabel = isBn
    ? isOpen
      ? 'চ্যাট বন্ধ করুন'
      : 'AI সহকারীর সাথে কথা বলুন'
    : isOpen
      ? 'Close assistant'
      : 'Chat with AI';

  const inviteText = isBn
    ? 'সাহায্য লাগবে? চ্যাট করুন!'
    : "Need help? Let's chat!";

  const greetingText = isBn
    ? 'হ্যালো! আপনার ব্যবসার জন্য সঠিক সমাধান খুঁজে পেতে আমি সাহায্য করতে প্রস্তুত।'
    : "Hey there! I'm here to help you find the right solution for your business.";

  const quickActions = [
    {
      id: 'services',
      label: isBn ? 'আমাদের সার্ভিস' : 'Our Services',
      icon: (
        <svg
          aria-hidden="true"
          fill="none"
          height="22"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="22"
        >
          <rect height="7" rx="1.5" width="7" x="3.5" y="3.5" />
          <rect height="7" rx="1.5" width="7" x="13.5" y="3.5" />
          <rect height="7" rx="1.5" width="7" x="3.5" y="13.5" />
          <rect height="7" rx="1.5" width="7" x="13.5" y="13.5" />
        </svg>
      ),
      onClick: () =>
        prefillPrompt(
          isBn
            ? 'আপনাদের এজেন্সি ব্র্যান্ডিং, মার্কেটিং, ওয়েব এবং AI-এর কোন কোন সার্ভিস দেয়?'
            : 'What services does your agency offer across branding, digital growth, web/software, and AI?',
        ),
    },
    {
      id: 'pricing',
      label: isBn ? 'প্রাইসিং' : 'Pricing',
      icon: (
        <svg
          aria-hidden="true"
          fill="none"
          height="22"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="22"
        >
          <path d="M12.6 3.5H6a2.5 2.5 0 0 0-2.5 2.5v6.6a2.5 2.5 0 0 0 .73 1.77l6.4 6.4a2.5 2.5 0 0 0 3.54 0l5.6-5.6a2.5 2.5 0 0 0 0-3.54l-6.4-6.4a2.5 2.5 0 0 0-1.77-.73Z" />
          <circle cx="8.5" cy="8.5" fill="currentColor" r="1.2" />
        </svg>
      ),
      onClick: () =>
        prefillPrompt(
          isBn
            ? 'আপনাদের প্রাইসিং এবং প্রজেক্ট এনগেজমেন্ট মডেল কীভাবে কাজ করে?'
            : 'How does your pricing and project engagement model work?',
        ),
    },
    {
      id: 'quote',
      label: isBn ? 'কোটেশন নিন' : 'Get a Quote',
      icon: (
        <svg
          aria-hidden="true"
          fill="none"
          height="22"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.8"
          viewBox="0 0 24 24"
          width="22"
        >
          <path d="M21 3 10 14" />
          <path d="M21 3 14.5 21 10 14 3 9.5 21 3Z" />
        </svg>
      ),
      onClick: () => {
        setShowPrivacyPanel(false);
        void openHandoffConversation();
      },
    },
  ];

  return (
    <div className={styles.root} lang={interfaceLanguage}>
      {isOpen && (
        <section
          aria-label={copy.brandName}
          className={styles.panel}
          id={panelId}
          role="dialog"
        >
          <header className={styles.header}>
            <svg
              aria-hidden="true"
              className={styles.headerWaves}
              preserveAspectRatio="none"
              viewBox="0 0 400 130"
            >
              <path
                d="M0 32C85 8 155 68 250 42C320 22 365 8 400 22V130H0V32Z"
                fill="rgba(59, 130, 246, 0.14)"
              />
              <path
                d="M0 64C100 92 195 36 300 66C350 80 380 74 400 62V130H0V64Z"
                fill="rgba(37, 99, 235, 0.12)"
              />
            </svg>

            <div className={styles.headerTop}>
              <div className={styles.brand}>
                <div className={styles.headerAvatarWrap}>
                  <AssistantAvatar className={styles.headerAvatar} size={52} />
                </div>
                <div className={styles.brandText}>
                  <strong>{copy.brandName}</strong>
                  <span className={styles.onlineStatus}>
                    <span aria-hidden="true" className={styles.onlineDot} />
                    <span>{isBn ? 'এখন অনলাইন' : 'Online now'}</span>
                  </span>
                </div>
              </div>

              <div className={styles.windowControls}>
                <button
                  aria-label={isBn ? 'চ্যাট মিনিমাইজ করুন' : 'Minimize chat'}
                  className={styles.windowBtn}
                  onClick={closePanel}
                  title={isBn ? 'মিনিমাইজ' : 'Minimize'}
                  type="button"
                >
                  <svg
                    aria-hidden="true"
                    fill="none"
                    height="16"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="2"
                    viewBox="0 0 20 20"
                    width="16"
                  >
                    <path d="M4 10h12" />
                  </svg>
                </button>
                <button
                  aria-label={copy.closePreview}
                  className={styles.windowBtn}
                  onClick={closePanel}
                  title={copy.closePreview}
                  type="button"
                >
                  <ChatIcon name="close" size={16} />
                </button>
              </div>
            </div>

            <div className={styles.toolbar}>
              <div className={styles.langSelectWrap}>
                <select
                  aria-label={copy.languageLabel}
                  className={styles.langSelect}
                  onChange={(event) => {
                    const next = event.target.value;
                    if (next === 'auto' || next === 'bn' || next === 'en') {
                      setLanguagePreference(next);
                    }
                  }}
                  value={languagePreference}
                >
                  <option value="auto">{copy.auto}</option>
                  <option value="bn">{copy.bangla}</option>
                  <option value="en">{copy.english}</option>
                </select>
                <svg
                  aria-hidden="true"
                  className={styles.langSelectChevron}
                  fill="none"
                  height="12"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  viewBox="0 0 16 16"
                  width="12"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              </div>

              <div className={styles.toolbarRight}>
                <button
                  aria-label={copy.newChat}
                  className={styles.toolbarBtn}
                  disabled={sending}
                  onClick={() => {
                    if (startNewChat()) {
                      clearWidgetConversationId();
                    }
                    setShowPrivacyPanel(false);
                  }}
                  title={copy.newChat}
                  type="button"
                >
                  <ChatIcon name="plus" size={15} />
                  <span>{copy.newChat}</span>
                </button>

                <button
                  aria-label={copy.talkToTeam}
                  className={`${styles.toolbarBtn} ${styles.handoffBtn}`}
                  disabled={sending}
                  onClick={() => {
                    setShowPrivacyPanel(false);
                    void openHandoffConversation();
                  }}
                  title={copy.talkToTeam}
                  type="button"
                >
                  <ChatIcon name="calendar" size={14} />
                  <span>{copy.talkToTeam}</span>
                </button>
              </div>
            </div>
          </header>

          <div className={styles.body}>
            {showPrivacyPanel && (
              <div className={styles.privacyCard} role="region">
                <div className={styles.privacyCardHeader}>
                  <h3>
                    {isBn ? 'AI ও গোপনীয়তা বিজ্ঞপ্তি' : 'AI & Privacy Notice'}
                  </h3>
                  <button
                    aria-label={copy.closePreview}
                    className={styles.iconCloseBtn}
                    onClick={() => setShowPrivacyPanel(false)}
                    type="button"
                  >
                    <ChatIcon name="close" size={15} />
                  </button>
                </div>
                <ul className={styles.privacyList}>
                  {isBn ? (
                    <>
                      <li>আপনি একটি AI সেলস কনসালট্যান্টের সাথে কথা বলছেন।</li>
                      <li>বার্তা ও ছবি Google Gemini দ্বারা প্রক্রিয়া করা হয়।</li>
                      <li>সেশন ধারাবাহিকতার জন্য HttpOnly কুকি সংরক্ষণ করা হয়।</li>
                    </>
                  ) : (
                    <>
                      <li>You are chatting with an AI sales consultant.</li>
                      <li>
                        Messages and uploaded images are processed by Google
                        Gemini.
                      </li>
                      <li>
                        An HttpOnly visitor session cookie maintains continuity.
                      </li>
                    </>
                  )}
                </ul>
                <small>Policy version: {policyVersion}</small>
                {conversationId && (
                  <div className={styles.privacyActions}>
                    <button
                      className={styles.privacyActionBtn}
                      disabled={privacyBusy}
                      onClick={() => void handleExportChat()}
                      type="button"
                    >
                      {isBn ? 'এক্সপোর্ট' : 'Export chat'}
                    </button>
                    <button
                      className={`${styles.privacyActionBtn} ${styles.danger}`}
                      disabled={privacyBusy}
                      onClick={() => {
                        void deleteConversationData().then((deletedId) => {
                          if (deletedId) {
                            clearWidgetConversationId();
                          }
                        });
                      }}
                      type="button"
                    >
                      {isBn ? 'ডেটা মুছুন' : 'Delete data'}
                    </button>
                    <button
                      className={styles.privacyActionBtn}
                      disabled={privacyBusy}
                      onClick={() =>
                        void toggleAiConsent(
                          aiConsentWithdrawn ? 'granted' : 'withdrawn',
                        )
                      }
                      type="button"
                    >
                      {aiConsentWithdrawn
                        ? isBn
                          ? 'AI চালু'
                          : 'Enable AI'
                        : isBn
                          ? 'AI বন্ধ'
                          : 'Pause AI'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {previewAttachment && (
              <div className={styles.attachmentPreview}>
                <div className={styles.privacyCardHeader}>
                  <span>{previewAttachment.originalFilename}</span>
                  <button
                    aria-label={copy.closePreview}
                    className={styles.iconCloseBtn}
                    onClick={() => setPreviewAttachment(null)}
                    type="button"
                  >
                    <ChatIcon name="close" size={15} />
                  </button>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  alt={previewAttachment.originalFilename}
                  src={previewAttachment.url}
                />
              </div>
            )}

            {messages.length === 0 ? (
              <div className={styles.welcome}>
                <div className={styles.greetingRow}>
                  <span aria-hidden="true" className={styles.greetingBadge}>
                    <svg
                      fill="none"
                      height="18"
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.9"
                      viewBox="0 0 24 24"
                      width="18"
                    >
                      <rect height="11" rx="3" width="14" x="5" y="7" />
                      <path d="M12 4v3M9.5 12.5h.01M14.5 12.5h.01M9.5 15.5h5" />
                    </svg>
                  </span>
                  <div className={styles.greetingBubble}>
                    <p>{greetingText}</p>
                  </div>
                </div>

                <div
                  aria-label={isBn ? 'দ্রুত অ্যাকশন' : 'Quick actions'}
                  className={styles.quickActions}
                >
                  {quickActions.map((action) => (
                    <button
                      className={styles.quickActionCard}
                      disabled={sending}
                      key={action.id}
                      onClick={action.onClick}
                      type="button"
                    >
                      <span className={styles.quickActionIcon}>
                        {action.icon}
                      </span>
                      <span className={styles.quickActionLabel}>
                        {action.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <MessageList
                aiConsentWithdrawn={aiConsentWithdrawn}
                assistantAvatar={<AssistantAvatar size={32} />}
                assistantLabel={copy.assistantLabel}
                conversationsLabel={copy.conversations}
                copiedId={copiedId}
                copiedLabel={copy.copied}
                copyLabel={copy.copy}
                handoff={{
                  showForm: showHandoffForm,
                  submitted: handoffSubmitted,
                  hasConversation: Boolean(conversationId),
                  interfaceLanguage,
                  title: copy.handoffTitle,
                  subtitle: copy.handoffSub,
                  name: handoffName,
                  email: handoffEmail,
                  phone: handoffPhone,
                  consent: handoffConsent,
                  saving: handoffSaving,
                  onNameChange: setHandoffName,
                  onEmailChange: setHandoffEmail,
                  onPhoneChange: setHandoffPhone,
                  onConsentChange: setHandoffConsent,
                  onSubmit: handleHandoffSubmit,
                  onDismiss: () => setShowHandoffForm(false),
                }}
                interfaceLanguage={interfaceLanguage}
                messages={messages}
                messagesEndRef={messagesEndRef}
                onCopyMessage={(message) => void copyReply(message)}
                onEnableAi={() => void toggleAiConsent('granted')}
                onOpenAttachment={(attachment) =>
                  setPreviewAttachment(attachment)
                }
                privacyBusy={privacyBusy}
                scanningLocalImage={scanningLocalImage}
                sending={sending}
                statusText={statusText}
                userLabel={copy.you}
              />
            )}

            {privacyNoticeMsg && (
              <p className={styles.notice} role="status">
                {privacyNoticeMsg}
              </p>
            )}
          </div>

          <ChatComposer
            attachImageLabel={copy.attachImage}
            canSend={canSend}
            composerHint={copy.composerHint}
            composerHintImage={copy.composerHintImage}
            error={error}
            fileInputRef={fileInputRef}
            infoText={sending && messages.length === 0 ? statusText : null}
            input={input}
            interfaceLanguage={interfaceLanguage}
            onClearImage={clearSelectedImage}
            onFileInputChange={handleFileInputChange}
            onInputChange={(value) => {
              clearPendingMessageId();
              setInput(value);
            }}
            onKeyDown={handleTextareaKeyDown}
            onOpenPrivacy={() => setShowPrivacyPanel((open) => !open)}
            onPaste={handlePaste}
            onSubmit={handleSubmit}
            placeholder={
              isBn ? 'আপনার বার্তা লিখুন…' : 'Type your message...'
            }
            removeImageLabel={copy.removeImage}
            selectedImage={selectedImage}
            sendLabel={copy.send}
            sending={sending}
            textareaRef={textareaRef}
          />
        </section>
      )}

      <div
        className={`${styles.launcherWrap}${isOpen ? ` ${styles.launcherWrapOpen}` : ''}`}
      >
        {!isOpen && (
          <button
            className={styles.inviteBubble}
            onClick={() => setIsOpen(true)}
            type="button"
          >
            <span>{inviteText}</span>
            <span aria-hidden="true" className={styles.inviteBubbleIcon}>
              <ChatIcon name="chat" size={14} />
            </span>
          </button>
        )}

        <button
          aria-controls={panelId}
          aria-expanded={isOpen}
          aria-label={launcherLabel}
          className={`${styles.launcher}${isOpen ? ` ${styles.launcherOpen}` : ''}`}
          onClick={() => setIsOpen((open) => !open)}
          ref={launcherRef}
          type="button"
        >
          {isOpen ? (
            <ChatIcon name="close" size={24} />
          ) : (
            <AssistantAvatar className={styles.launcherAvatar} size={58} />
          )}
          {!isOpen && (
            <span aria-hidden="true" className={styles.launcherOnlineDot} />
          )}
        </button>
      </div>
    </div>
  );
}

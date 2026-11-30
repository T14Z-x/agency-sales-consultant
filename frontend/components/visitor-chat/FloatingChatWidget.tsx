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
import { ChatComposer } from '@/components/visitor-chat/ChatComposer';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import { MessageList } from '@/components/visitor-chat/MessageList';
import { DEFAULT_VISITOR_API_BASE_URL } from '@/lib/visitor-chat/api';
import type { ChatMessage, MessageAttachment } from '@/lib/visitor-chat/types';
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';
import styles from './FloatingChatWidget.module.css';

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
    openHandoffConversation,
    submitMessage,
    submitHandoff,
    toggleAiConsent,
    exportConversationData,
    deleteConversationData,
  } = useVisitorChat({
    apiBaseUrl,
    onImageCleared: () => {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
  });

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
    textarea.style.height = `${Math.min(textarea.scrollHeight, 140)}px`;
  }, [input, isOpen]);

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

  const launcherLabel =
    interfaceLanguage === 'bn'
      ? isOpen
        ? 'চ্যাট বন্ধ করুন'
        : 'AI সহকারীর সাথে কথা বলুন'
      : isOpen
        ? 'Close assistant'
        : 'Chat with AI';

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
            <div className={styles.brand}>
              <span aria-hidden="true" className={styles.brandMark}>
                A
              </span>
              <span className={styles.brandText}>
                <strong>{copy.brandName}</strong>
                <small>{copy.agency}</small>
              </span>
            </div>

            <div className={styles.headerActions}>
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

              <button
                aria-label={copy.newChat}
                className={styles.headerBtn}
                disabled={sending}
                onClick={() => {
                  startNewChat();
                  setShowPrivacyPanel(false);
                }}
                title={copy.newChat}
                type="button"
              >
                <ChatIcon name="plus" size={16} />
              </button>

              <button
                aria-label={copy.talkToTeam}
                className={`${styles.headerBtn} ${styles.handoffBtn}`}
                disabled={sending}
                onClick={() => {
                  setShowPrivacyPanel(false);
                  void openHandoffConversation();
                }}
                title={copy.talkToTeam}
                type="button"
              >
                <ChatIcon name="calendar" size={16} />
              </button>

              <button
                aria-label={copy.closePreview}
                className={styles.headerBtn}
                onClick={() => {
                  setIsOpen(false);
                  launcherRef.current?.focus();
                }}
                title={copy.closePreview}
                type="button"
              >
                <ChatIcon name="close" size={16} />
              </button>
            </div>
          </header>

          <div className={styles.body}>
            {showPrivacyPanel && (
              <div className={styles.privacyCard} role="region">
                <div className={styles.privacyCardHeader}>
                  <h3>
                    {interfaceLanguage === 'bn'
                      ? 'AI ও গোপনীয়তা বিজ্ঞপ্তি'
                      : 'AI & Privacy Notice'}
                  </h3>
                  <button
                    aria-label={copy.closePreview}
                    className={styles.headerBtn}
                    onClick={() => setShowPrivacyPanel(false)}
                    type="button"
                  >
                    <ChatIcon name="close" size={15} />
                  </button>
                </div>
                <ul className={styles.privacyList}>
                  {interfaceLanguage === 'bn' ? (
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
                      {interfaceLanguage === 'bn' ? 'এক্সপোর্ট' : 'Export chat'}
                    </button>
                    <button
                      className={`${styles.privacyActionBtn} ${styles.danger}`}
                      disabled={privacyBusy}
                      onClick={() => void deleteConversationData()}
                      type="button"
                    >
                      {interfaceLanguage === 'bn' ? 'ডেটা মুছুন' : 'Delete data'}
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
                        ? interfaceLanguage === 'bn'
                          ? 'AI চালু'
                          : 'Enable AI'
                        : interfaceLanguage === 'bn'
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
                    className={styles.headerBtn}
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
                <h2>{copy.greeting}</h2>
                <p className={styles.welcomeSub}>{copy.greetingSub}</p>
                <div className={styles.suggestions}>
                  {copy.suggestions.map((suggestion) => (
                    <button
                      className={styles.suggestionBtn}
                      disabled={sending}
                      key={suggestion.id}
                      onClick={() => {
                        if (sending) return;
                        clearPendingMessageId();
                        setInput(suggestion.prompt);
                        textareaRef.current?.focus();
                      }}
                      type="button"
                    >
                      <ChatIcon name={suggestion.icon} size={17} />
                      <span className={styles.suggestionBody}>
                        <strong>{suggestion.title}</strong>
                        <span>{suggestion.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <MessageList
                aiConsentWithdrawn={aiConsentWithdrawn}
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
            placeholder={copy.placeholder}
            removeImageLabel={copy.removeImage}
            selectedImage={selectedImage}
            sendLabel={copy.send}
            sending={sending}
            textareaRef={textareaRef}
          />
        </section>
      )}

      <button
        aria-controls={panelId}
        aria-expanded={isOpen}
        aria-label={launcherLabel}
        className={styles.launcher}
        onClick={() => setIsOpen((open) => !open)}
        ref={launcherRef}
        type="button"
      >
        <ChatIcon name={isOpen ? 'close' : 'chat'} size={20} />
        <span>{isOpen ? copy.closePreview : copy.brandName}</span>
      </button>
    </div>
  );
}

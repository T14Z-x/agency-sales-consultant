'use client';

import {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AssistantAvatar } from '@/components/visitor-chat/AssistantAvatar';
import { ChatComposer } from '@/components/visitor-chat/ChatComposer';
import { ChatIcon } from '@/components/visitor-chat/ChatIcon';
import { MessageList } from '@/components/visitor-chat/MessageList';
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';
import type {
  ChatMessage,
  MessageAttachment,
  RecentChat,
  Theme,
} from '@/lib/visitor-chat/types';

const RECENT_CHATS_STORAGE_KEY = 'ai_sales_recent_chats';

export default function Home() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [lightbox, setLightbox] = useState<MessageAttachment | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>('light');
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [recentChats, setRecentChats] = useState<RecentChat[]>([]);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);

  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const firstNavRef = useRef<HTMLButtonElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  function removeRecentChat(id: string) {
    setRecentChats((current) => {
      const next = current.filter((item) => item.id !== id);
      try {
        localStorage.setItem(RECENT_CHATS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }

  function saveRecentChat(id: string, titleText: string) {
    const trimmed = titleText.trim().slice(0, 48) || 'Consultation';
    setRecentChats((current) => {
      const existing = current.find((item) => item.id === id);
      const nextItem: RecentChat = {
        id,
        title: existing?.title || trimmed,
        updatedAt: new Date().toISOString(),
      };
      const next = [nextItem, ...current.filter((item) => item.id !== id)].slice(
        0,
        10,
      );
      try {
        localStorage.setItem(RECENT_CHATS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }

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
    setError,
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
    startNewChat: resetVisitorChat,
    acceptImageFile: acceptVisitorImageFile,
    loadConversation,
    openHandoffConversation,
    submitMessage,
    submitHandoff,
    toggleAiConsent,
    exportConversationData,
    deleteConversationData,
  } = useVisitorChat({
    onConversationUsed: saveRecentChat,
    onConversationUnavailable: removeRecentChat,
    onImageCleared: () => {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    },
  });

  const isLanding = messages.length === 0;
  const isBn = interfaceLanguage === 'bn';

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
        selectSuggestion(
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
        selectSuggestion(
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
        void openHandoffManually();
      },
    },
  ];

  useEffect(() => {
    if (!sidebarOpen) {
      return;
    }
    firstNavRef.current?.focus();
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setSidebarOpen(false);
        menuButtonRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!lightbox) {
      return;
    }
    lightboxCloseRef.current?.focus();
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setLightbox(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightbox]);

  useEffect(() => {
    if (!showPrivacyModal) {
      return;
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        setShowPrivacyModal(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showPrivacyModal]);

  useEffect(() => {
    if (messages.length > 0 || sending) {
      messagesEndRef.current?.scrollIntoView({
        block: 'end',
        behavior: 'smooth',
      });
    }
  }, [messages, sending, statusText]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  }, [input]);

  useEffect(() => {
    const applied = document.documentElement.getAttribute('data-theme');
    setTheme(applied === 'dark' ? 'dark' : 'light');
    try {
      const saved = localStorage.getItem(RECENT_CHATS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setRecentChats(parsed.slice(0, 10));
        }
      }
    } catch {
      // Ignore storage errors in private browsing.
    }
  }, []);

  async function openRecentChat(id: string) {
    if (sending || loadingChatId) return;
    setLoadingChatId(id);
    try {
      const loaded = await loadConversation(id);
      if (loaded) {
        setSidebarOpen(false);
      }
    } finally {
      setLoadingChatId(null);
    }
  }

  async function openHandoffManually() {
    setSidebarOpen(false);
    await openHandoffConversation();
  }

  useEffect(() => {
    if (!copiedId) {
      return;
    }
    const timer = window.setTimeout(() => setCopiedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  function applyTheme(next: Theme) {
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      // Storage can be unavailable (private mode); the choice still applies for this visit.
    }
  }

  function startNewChat() {
    if (resetVisitorChat()) {
      setSidebarOpen(false);
    }
  }

  function acceptImageFile(file: File) {
    if (acceptVisitorImageFile(file)) {
      textareaRef.current?.focus();
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      acceptImageFile(file);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (sending) {
      return;
    }
    const imageItem = Array.from(event.clipboardData.items).find(
      (item) => item.kind === 'file' && item.type.startsWith('image/'),
    );
    const file = imageItem?.getAsFile();
    if (file) {
      event.preventDefault();
      acceptImageFile(file);
    }
  }

  function hasFiles(event: DragEvent<HTMLElement>): boolean {
    return Array.from(event.dataTransfer.types).includes('Files');
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event) || sending) {
      return;
    }
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (hasFiles(event)) {
      event.preventDefault();
    }
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event)) {
      return;
    }
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) {
      setDragActive(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    if (sending) {
      return;
    }
    const file = Array.from(event.dataTransfer.files).find((candidate) =>
      candidate.type.startsWith('image/'),
    );
    if (file) {
      acceptImageFile(file);
    } else {
      setError(copy.imageTypeError);
    }
  }

  function selectSuggestion(prompt: string) {
    if (sending) {
      return;
    }
    clearPendingMessageId();
    setInput(prompt);
    setSidebarOpen(false);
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

  function handleHandoffSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitHandoff();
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

  async function handleDeleteMyData() {
    const deletedId = await deleteConversationData();
    if (deletedId) {
      removeRecentChat(deletedId);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage();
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

  return (
    <main className="app" lang={interfaceLanguage}>
      {sidebarOpen && (
        <button
          aria-label={copy.menu}
          className="scrim"
          onClick={() => setSidebarOpen(false)}
          type="button"
        />
      )}

      <aside
        aria-label={copy.navigation}
        className={`sidebar${sidebarOpen ? ' is-open' : ''}`}
        id="sidebar"
      >
        <div className="brand">
          <span className="brand-avatar-wrap">
            <AssistantAvatar size={38} />
            <span aria-hidden="true" className="brand-online-dot" />
          </span>
          <span className="brand-text">
            <strong>{copy.brandName}</strong>
            <small>{copy.agency}</small>
          </span>
        </div>

        <button
          className="new-chat"
          disabled={sending}
          onClick={startNewChat}
          ref={firstNavRef}
          type="button"
        >
          <ChatIcon name="plus" size={18} />
          <span>{copy.newChat}</span>
        </button>

        <nav aria-label={copy.navigation} className="nav">
          <div className="sidebar-section-label">{copy.recentChats}</div>
          {recentChats.length === 0 ? (
            <p className="recent-chat-empty">{copy.recentChatsEmpty}</p>
          ) : (
            <div className="recent-chats">
              {recentChats.map((chat) => (
                <button
                  className={`recent-chat-item${
                    chat.id === conversationId ? ' is-active' : ''
                  }`}
                  disabled={sending || loadingChatId === chat.id}
                  key={chat.id}
                  onClick={() => void openRecentChat(chat.id)}
                  title={chat.title}
                  type="button"
                >
                  <ChatIcon name="chat" size={16} />
                  <span>{chat.title}</span>
                </button>
              ))}
            </div>
          )}
        </nav>

        <div className="sidebar-footer">
          <button
            className="sidebar-handoff-btn"
            disabled={sending}
            onClick={() => void openHandoffManually()}
            type="button"
          >
            <ChatIcon name="calendar" size={16} />
            <span>{copy.talkToTeam}</span>
          </button>
          {conversationId && (
            <div className="sidebar-privacy-actions">
              <button
                className="sidebar-mini-btn"
                disabled={privacyBusy}
                onClick={() => void handleExportChat()}
                type="button"
              >
                {interfaceLanguage === 'bn' ? 'এক্সপোর্ট' : 'Export chat'}
              </button>
              <button
                className="sidebar-mini-btn danger"
                disabled={privacyBusy}
                onClick={() => void handleDeleteMyData()}
                type="button"
              >
                {interfaceLanguage === 'bn' ? 'ডেটা মুছুন' : 'Delete data'}
              </button>
              <button
                className="sidebar-mini-btn"
                disabled={privacyBusy}
                onClick={() =>
                  void toggleAiConsent(aiConsentWithdrawn ? 'granted' : 'withdrawn')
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
      </aside>

      <section
        className="main"
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
      >
        <header className="topbar">
          <button
            aria-controls="sidebar"
            aria-expanded={sidebarOpen}
            aria-label={copy.menu}
            className="icon-button menu-toggle"
            onClick={() => setSidebarOpen((open) => !open)}
            ref={menuButtonRef}
            type="button"
          >
            <ChatIcon name="menu" />
          </button>

          <span className="topbar-title">{copy.brandName}</span>

          <div className="topbar-actions">
          <button
            className="topbar-handoff-btn"
            disabled={sending}
            onClick={() => void openHandoffManually()}
            title={copy.talkToTeam}
            type="button"
          >
            <ChatIcon name="calendar" size={15} />
            <span>{copy.talkToTeam}</span>
          </button>
          <div aria-label="Color theme" className="theme-pill" role="group">
            <button
              aria-label={copy.switchToLight}
              aria-pressed={theme === 'light'}
              className={theme === 'light' ? 'is-active' : ''}
              onClick={() => applyTheme('light')}
              title={copy.switchToLight}
              type="button"
            >
              <ChatIcon name="sun" size={16} />
            </button>
            <button
              aria-label={copy.switchToDark}
              aria-pressed={theme === 'dark'}
              className={theme === 'dark' ? 'is-active' : ''}
              onClick={() => applyTheme('dark')}
              title={copy.switchToDark}
              type="button"
            >
              <ChatIcon name="moon" size={16} />
            </button>
          </div>

          <label className="language">
            <span className="sr-only">{copy.languageLabel}</span>
            <select
              aria-label={copy.languageLabel}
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
            <ChatIcon className="language-chevron" name="chevron" size={16} />
          </label>
          </div>
        </header>

        <div className="scroll">
          {isLanding ? (
            <section className="welcome">
              <div className="home-welcome-card">
                <div className="home-hero-header">
                  <svg
                    aria-hidden="true"
                    className="home-hero-waves"
                    preserveAspectRatio="none"
                    viewBox="0 0 600 140"
                  >
                    <path
                      d="M0 36C125 10 235 76 375 46C480 24 545 10 600 24V140H0V36Z"
                      fill="rgba(59, 130, 246, 0.14)"
                    />
                    <path
                      d="M0 70C150 100 295 40 450 72C525 88 570 80 600 66V140H0V70Z"
                      fill="rgba(37, 99, 235, 0.12)"
                    />
                  </svg>

                  <div className="home-hero-brand">
                    <div className="home-hero-avatar-wrap">
                      <AssistantAvatar size={64} />
                    </div>
                    <div className="home-hero-text">
                      <h1>{copy.brandName}</h1>
                      <div className="home-hero-meta">
                        <span className="home-online-status">
                          <span aria-hidden="true" className="home-online-dot" />
                          <span>{isBn ? 'এখন অনলাইন' : 'Online now'}</span>
                        </span>
                        <span aria-hidden="true" className="welcome-identity-sep">
                          ·
                        </span>
                        <span className="home-hero-agency">{copy.agency}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="home-hero-body">
                  <div className="home-greeting-row">
                    <span aria-hidden="true" className="home-greeting-badge">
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
                    <div className="home-greeting-bubble">
                      <p>
                        {isBn
                          ? '👋 হ্যালো! আপনার ব্যবসার জন্য সঠিক সমাধান খুঁজে পেতে আমি সাহায্য করতে প্রস্তুত।'
                          : "👋 Hey there! I'm here to help you find the right solution for your business."}
                      </p>
                    </div>
                  </div>

                  <div
                    aria-label={isBn ? 'দ্রুত অ্যাকশন' : 'Quick actions'}
                    className="home-quick-grid"
                  >
                    {quickActions.map((action) => (
                      <button
                        className="home-quick-card"
                        disabled={sending}
                        key={action.id}
                        onClick={action.onClick}
                        type="button"
                      >
                        <span className="home-quick-icon">{action.icon}</span>
                        <span className="home-quick-label">{action.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                className="dropzone-compact"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                <span aria-hidden="true" className="dropzone-icon">
                  <ChatIcon name="image" size={18} />
                </span>
                <span className="dropzone-text">
                  <strong>{copy.dropZoneTitle}</strong>
                  <span>{copy.dropZoneBody}</span>
                </span>
              </button>

              <div className="privacy-banner">
                <span>
                  {interfaceLanguage === 'bn'
                    ? 'আপনি একজন AI সেলস কনসালট্যান্টের সাথে কথা বলছেন। বার্তা ও ছবি Google Gemini দ্বারা প্রক্রিয়া করা হয়।'
                    : 'You are chatting with an AI sales consultant. Messages & images are processed by Google Gemini.'}
                </span>
                <button
                  className="privacy-link"
                  onClick={() => setShowPrivacyModal(true)}
                  type="button"
                >
                  {interfaceLanguage === 'bn' ? 'গোপনীয়তা নীতি' : 'Privacy Notice'}
                </button>
              </div>
              {privacyNoticeMsg && (
                <p className="error is-info" role="status" style={{ marginTop: 12 }}>
                  {privacyNoticeMsg}
                </p>
              )}
            </section>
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
              onOpenAttachment={(attachment) => setLightbox(attachment)}
              privacyBusy={privacyBusy}
              scanningLocalImage={scanningLocalImage}
              sending={sending}
              statusText={statusText}
              userLabel={copy.you}
            />
          )}
        </div>

        <ChatComposer
          attachImageLabel={copy.attachImage}
          canSend={canSend}
          composerHint={copy.composerHint}
          composerHintImage={copy.composerHintImage}
          error={error}
          fileInputRef={fileInputRef}
          infoText={sending && isLanding ? statusText : null}
          input={input}
          interfaceLanguage={interfaceLanguage}
          onClearImage={clearSelectedImage}
          onFileInputChange={handleFileInputChange}
          onInputChange={(value) => {
            clearPendingMessageId();
            setInput(value);
          }}
          onKeyDown={handleTextareaKeyDown}
          onOpenPrivacy={() => setShowPrivacyModal(true)}
          onPaste={handlePaste}
          onSubmit={handleSubmit}
          placeholder={copy.placeholder}
          removeImageLabel={copy.removeImage}
          selectedImage={selectedImage}
          sendLabel={copy.send}
          sending={sending}
          textareaRef={textareaRef}
        />

        {showPrivacyModal && (
          <div
            aria-labelledby="privacy-modal-title"
            aria-modal="true"
            className="privacy-modal-backdrop"
            onClick={() => setShowPrivacyModal(false)}
            role="dialog"
          >
            <div className="privacy-modal" onClick={(e) => e.stopPropagation()}>
              <div className="privacy-modal-header">
                <h2 id="privacy-modal-title">
                  {interfaceLanguage === 'bn'
                    ? 'AI ও গোপনীয়তা বিজ্ঞপ্তি'
                    : 'AI & Privacy Notice'}
                </h2>
                <button
                  aria-label="Close"
                  className="icon-button small"
                  onClick={() => setShowPrivacyModal(false)}
                  type="button"
                >
                  <ChatIcon name="close" size={16} />
                </button>
              </div>
              <ul>
                {interfaceLanguage === 'bn' ? (
                  <>
                    <li>আপনি আমাদের এজেন্সির একটি AI সেলস কনসালট্যান্টের সাথে কথা বলছেন, সরাসরি মানুষের সাথে নয়।</li>
                    <li>আপনার বার্তা ও আপলোড করা ছবি উত্তর তৈরির জন্য Google Gemini-তে পাঠানো হয়।</li>
                    <li>কথোপকথন চালিয়ে যেতে আপনার বার্তা, ছবি এবং একটি HttpOnly সেশন কুকি সংরক্ষণ করা হয়।</li>
                    <li>ফলো-আপের জন্য যোগাযোগের তথ্য কেবল আপনার স্পষ্ট সম্মতি নিয়েই নেওয়া হয়।</li>
                    <li>সাইডবারের Export বা Delete বোতাম থেকে আপনি চ্যাট ডাউনলোড বা ডেটা মুছে ফেলার অনুরোধ করতে পারেন (ডাটাবেস ব্যাকআপ নির্ধারিত মেয়াদ শেষে স্বয়ংক্রিয়ভাবে মেয়াদোত্তীর্ণ হয়)।</li>
                  </>
                ) : (
                  <>
                    <li>You are communicating with an AI sales consultant, not a human employee.</li>
                    <li>Messages and uploaded images are processed by Google Gemini to understand your needs and draft replies.</li>
                    <li>We store conversation messages, uploaded images, and an HttpOnly visitor session cookie to maintain continuity.</li>
                    <li>Contact details for team follow-up are collected only when you submit them with explicit consent.</li>
                    <li>You can export your conversation or request data deletion at any time from the sidebar (note: database backups expire on their scheduled rotation).</li>
                  </>
                )}
              </ul>
              <small style={{ color: 'var(--faint)' }}>
                Policy version: {policyVersion}
              </small>
            </div>
          </div>
        )}

        {dragActive && (
          <div aria-hidden="true" className="drop-overlay">
            <div className="drop-overlay-card">
              <ChatIcon name="image" size={28} />
              <span>{copy.dropOverlay}</span>
            </div>
          </div>
        )}
      </section>

      {lightbox && (
        <div
          aria-label={lightbox.originalFilename}
          aria-modal="true"
          className="lightbox"
          onClick={() => setLightbox(null)}
          role="dialog"
        >
          <button
            aria-label={copy.closePreview}
            className="lightbox-close"
            onClick={() => setLightbox(null)}
            ref={lightboxCloseRef}
            type="button"
          >
            <ChatIcon name="close" size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={lightbox.originalFilename}
            onClick={(event) => event.stopPropagation()}
            src={lightbox.url}
          />
        </div>
      )}
    </main>
  );
}

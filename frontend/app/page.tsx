'use client';

import {
  ChangeEvent,
  ClipboardEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useVisitorChat } from '@/lib/visitor-chat/useVisitorChat';
import type {
  ChatMessage,
  IconName,
  MessageAttachment,
  RecentChat,
  Theme,
} from '@/lib/visitor-chat/types';

const RECENT_CHATS_STORAGE_KEY = 'ai_sales_recent_chats';

function Icon({
  name,
  size = 20,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  const paths: Record<IconName, ReactNode> = {
    calendar: (
      <>
        <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
        <path d="M8 3v4M16 3v4M3.5 10h17" />
      </>
    ),
    chat: (
      <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-6.5A7.5 7.5 0 1 1 20 11.5Z" />
    ),
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    chevron: <path d="m7 10 5 5 5-5" />,
    close: <path d="M18 6 6 18M6 6l12 12" />,
    copy: (
      <>
        <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
        <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
      </>
    ),
    file: (
      <>
        <path d="M6 3.5h8l5 5V20a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V5a1.5 1.5 0 0 1 1-1.5Z" />
        <path d="M14 3.5V9h5" />
      </>
    ),
    folder: (
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2h7A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5Z" />
    ),
    help: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M9.6 9a2.5 2.5 0 1 1 4.7 1.2c-.9 1.2-2.3 1.3-2.3 3.3M12 17.2v.1" />
      </>
    ),
    image: (
      <>
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
        <circle cx="9" cy="9.5" r="1.5" />
        <path d="m20.5 15.5-4.5-4.5-6.5 6.5" />
      </>
    ),
    layers: (
      <>
        <path d="m12 3 9 5-9 5-9-5 9-5Z" />
        <path d="m3 12 9 5 9-5M3 16l9 5 9-5" />
      </>
    ),
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
    plus: <path d="M12 5v14M5 12h14" />,
    send: <path d="M12 19V5m0 0-6 6m6-6 6 6" />,
    shop: (
      <>
        <path d="M4 9.5h16l-1.2 11H5.2L4 9.5Z" />
        <path d="M8 9.5a4 4 0 0 1 8 0" />
      </>
    ),
    spark: (
      <path d="m12 3 1.8 5.4L19 10l-5.2 1.6L12 17l-1.8-5.4L5 10l5.2-1.6L12 3Z" />
    ),
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
      </>
    ),
    website: (
      <>
        <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
        <path d="M3.5 9.5h17M7 7h.01M10 7h.01" />
      </>
    ),
  };

  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      height={size}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={1.8}
      viewBox="0 0 24 24"
      width={size}
    >
      {paths[name]}
    </svg>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern =
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      tokens.push(<strong key={`b-${key++}`}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      tokens.push(<code key={`c-${key++}`}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (linkMatch) {
        tokens.push(
          <a
            href={linkMatch[2]}
            key={`a-${key++}`}
            rel="noopener noreferrer"
            target="_blank"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        tokens.push(token);
      }
    } else if (token.startsWith('*') && token.endsWith('*')) {
      tokens.push(<em key={`i-${key++}`}>{token.slice(1, -1)}</em>);
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function FormattedMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listType: 'ul' | 'ol' | null = null;
  let listItems: string[] = [];
  let paragraphLines: string[] = [];

  function flushParagraph() {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join('\n').trim();
    if (text) {
      blocks.push(
        <p key={`p-${blocks.length}`}>{renderInlineMarkdown(text)}</p>,
      );
    }
    paragraphLines = [];
  }

  function flushList() {
    if (!listType || listItems.length === 0) return;
    const items = listItems.map((item, idx) => (
      <li key={idx}>{renderInlineMarkdown(item)}</li>
    ));
    blocks.push(
      listType === 'ul' ? (
        <ul key={`ul-${blocks.length}`}>{items}</ul>
      ) : (
        <ol key={`ol-${blocks.length}`}>{items}</ol>
      ),
    );
    listType = null;
    listItems = [];
  }

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const ulMatch = /^\s*[-*•]\s+(.*)$/.exec(line);
    const olMatch = /^\s*\d+\.\s+(.*)$/.exec(line);

    if (ulMatch) {
      flushParagraph();
      if (listType === 'ol') flushList();
      listType = 'ul';
      listItems.push(ulMatch[1]);
    } else if (olMatch) {
      flushParagraph();
      if (listType === 'ul') flushList();
      listType = 'ol';
      listItems.push(olMatch[1]);
    } else if (line.trim() === '') {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraphLines.push(line);
    }
  }

  flushParagraph();
  flushList();

  return <div className="message-markdown">{blocks}</div>;
}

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
          <span aria-hidden="true" className="brand-mark">
            A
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
          <Icon name="plus" size={18} />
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
                  <Icon name="chat" size={16} />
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
            <Icon name="calendar" size={16} />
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
            <Icon name="menu" />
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
            <Icon name="calendar" size={15} />
            <span>{copy.talkToTeam}</span>
          </button>
          <div aria-label="Color theme" className="theme-pill" role="group">
            <button
              aria-label={copy.switchToLight}
              className={theme === 'light' ? 'is-active' : ''}
              onClick={() => applyTheme('light')}
              title={copy.switchToLight}
              type="button"
            >
              <Icon name="sun" size={16} />
            </button>
            <button
              aria-label={copy.switchToDark}
              className={theme === 'dark' ? 'is-active' : ''}
              onClick={() => applyTheme('dark')}
              title={copy.switchToDark}
              type="button"
            >
              <Icon name="moon" size={16} />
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
            <Icon className="language-chevron" name="chevron" size={16} />
          </label>
          </div>
        </header>

        <div className="scroll">
          {isLanding ? (
            <section className="welcome">
              <h1>{copy.greeting}</h1>
              <p className="welcome-sub">{copy.greetingSub}</p>

              <p className="suggestions-label">{copy.suggestionsLabel}</p>
              <div className="suggestions-grid">
                {copy.suggestions.map((suggestion) => (
                  <button
                    className="suggestion-card"
                    disabled={sending}
                    key={suggestion.id}
                    onClick={() => selectSuggestion(suggestion.prompt)}
                    type="button"
                  >
                    <span aria-hidden="true" className="suggestion-card-icon">
                      <Icon name={suggestion.icon} size={18} />
                    </span>
                    <span className="suggestion-card-body">
                      <strong>{suggestion.title}</strong>
                      <span>{suggestion.description}</span>
                    </span>
                  </button>
                ))}
              </div>

              <button
                className="dropzone-compact"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                <span aria-hidden="true" className="dropzone-icon">
                  <Icon name="image" size={18} />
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
            <section aria-label={copy.conversations} className="thread">
              {messages.map((message) => (
                <article className={`message ${message.role}`} key={message.id}>
                  {message.role === 'assistant' && (
                    <span aria-hidden="true" className="avatar">
                      A
                    </span>
                  )}
                  <div className="message-body">
                    <span className="message-role">
                      {message.role === 'assistant'
                        ? copy.assistantLabel
                        : copy.you}
                    </span>
                    {message.attachment && (
                      <button
                        className={`message-image${
                          scanningLocalImage &&
                          message.attachment.id === 'local-preview'
                            ? ' is-scanning'
                            : ''
                        }`}
                        onClick={() => setLightbox(message.attachment ?? null)}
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
                      <FormattedMessage content={message.content} />
                    ) : (
                      <p className="message-text">{message.content}</p>
                    )}
                    {message.role === 'assistant' && (
                      <button
                        className="copy-button"
                        onClick={() => void copyReply(message)}
                        type="button"
                      >
                        <Icon
                          name={copiedId === message.id ? 'check' : 'copy'}
                          size={15}
                        />
                        <span>
                          {copiedId === message.id ? copy.copied : copy.copy}
                        </span>
                      </button>
                    )}
                  </div>
                </article>
              ))}

              {sending && (
                <article
                  aria-live="polite"
                  className="message assistant"
                  role="status"
                >
                  <span aria-hidden="true" className="avatar is-working">
                    A
                  </span>
                  <div className="message-body">
                    <span className="message-role">{copy.assistantLabel}</span>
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
              {showHandoffForm && conversationId && !handoffSubmitted && (
                <form className="handoff-card" onSubmit={handleHandoffSubmit}>
                  <div className="handoff-header">
                    <strong>{copy.handoffTitle}</strong>
                    <span>{copy.handoffSub}</span>
                  </div>
                  <div className="handoff-fields">
                    <input
                      className="handoff-input"
                      onChange={(e) => setHandoffName(e.target.value)}
                      placeholder={interfaceLanguage === 'bn' ? 'আপনার নাম' : 'Your name'}
                      value={handoffName}
                    />
                    <input
                      className="handoff-input"
                      onChange={(e) => setHandoffEmail(e.target.value)}
                      placeholder={interfaceLanguage === 'bn' ? 'ইমেইল' : 'Email address'}
                      type="email"
                      value={handoffEmail}
                    />
                    <input
                      className="handoff-input"
                      onChange={(e) => setHandoffPhone(e.target.value)}
                      placeholder={interfaceLanguage === 'bn' ? 'ফোন / WhatsApp' : 'Phone / WhatsApp'}
                      value={handoffPhone}
                    />
                  </div>
                  <label className="handoff-consent">
                    <input
                      checked={handoffConsent}
                      onChange={(e) => setHandoffConsent(e.target.checked)}
                      type="checkbox"
                    />
                    <span>
                      {interfaceLanguage === 'bn'
                        ? 'এই অনুসন্ধানের বিষয়ে ফলো-আপ করার জন্য এজেন্সি আমার যোগাযোগের তথ্য সংরক্ষণ করতে পারবে—এতে আমি সম্মত।'
                        : 'I agree to the agency storing my contact details to follow up on this inquiry.'}
                    </span>
                  </label>
                  <div className="handoff-actions">
                    <button
                      className="handoff-submit"
                      disabled={
                        handoffSaving ||
                        !handoffConsent ||
                        (!handoffEmail.trim() && !handoffPhone.trim())
                      }
                      type="submit"
                    >
                      {handoffSaving
                        ? '...'
                        : interfaceLanguage === 'bn'
                          ? 'রিকোয়েস্ট পাঠান'
                          : 'Request Follow-up'}
                    </button>
                    <button
                      className="handoff-dismiss"
                      onClick={() => setShowHandoffForm(false)}
                      type="button"
                    >
                      {interfaceLanguage === 'bn' ? 'এখন নয়' : 'Dismiss'}
                    </button>
                  </div>
                </form>
              )}
              {handoffSubmitted && (
                <div className="handoff-success" role="status">
                  <Icon name="check" size={18} />
                  <span>
                    {interfaceLanguage === 'bn'
                      ? 'ধন্যবাদ! আপনার যোগাযোগের তথ্য আমাদের টিমের কিউতে যুক্ত হয়েছে।'
                      : 'Thanks! Your contact details have been logged for our team to follow up.'}
                  </span>
                </div>
              )}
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
                    onClick={() => void toggleAiConsent('granted')}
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
          )}
        </div>

        <footer className="composer-wrap">
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {sending && isLanding && (
            <p className="error is-info" role="status">
              {statusText}
            </p>
          )}

          <form className="composer" onSubmit={handleSubmit}>
            {selectedImage && (
              <div className="attachment">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt={selectedImage.file.name} src={selectedImage.previewUrl} />
                <span className="attachment-meta">
                  <span className="attachment-name">{selectedImage.file.name}</span>
                  <span className="attachment-size">
                    {formatFileSize(selectedImage.file.size)}
                  </span>
                </span>
                <button
                  aria-label={copy.removeImage}
                  className="icon-button small"
                  disabled={sending}
                  onClick={clearSelectedImage}
                  title={copy.removeImage}
                  type="button"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}

            <div className="composer-row">
              <input
                accept="image/png,image/jpeg,image/webp"
                aria-label={copy.attachImage}
                className="sr-only"
                disabled={sending}
                onChange={handleFileInputChange}
                ref={fileInputRef}
                tabIndex={-1}
                type="file"
              />
              <button
                aria-label={copy.attachImage}
                className="icon-button"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                title={copy.attachImage}
                type="button"
              >
                <Icon name="image" />
              </button>
              <textarea
                aria-label={copy.placeholder}
                disabled={sending}
                onChange={(event) => {
                  clearPendingMessageId();
                  setInput(event.target.value);
                }}
                onKeyDown={handleTextareaKeyDown}
                onPaste={handlePaste}
                placeholder={copy.placeholder}
                ref={textareaRef}
                rows={1}
                value={input}
              />
              <button
                aria-label={copy.send}
                className="send"
                disabled={!canSend}
                title={copy.send}
                type="submit"
              >
                <Icon name="send" size={19} />
              </button>
            </div>
          </form>
          <p className="hint">
            {selectedImage && !input.trim()
              ? copy.composerHintImage
              : copy.composerHint}{' '}
            ·{' '}
            <button
              className="privacy-link"
              onClick={() => setShowPrivacyModal(true)}
              type="button"
            >
              {interfaceLanguage === 'bn' ? 'গোপনীয়তা নীতি' : 'Privacy'}
            </button>
          </p>
        </footer>

        {showPrivacyModal && (
          <div
            aria-modal="true"
            className="privacy-modal-backdrop"
            onClick={() => setShowPrivacyModal(false)}
            role="dialog"
          >
            <div className="privacy-modal" onClick={(e) => e.stopPropagation()}>
              <div className="privacy-modal-header">
                <h2>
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
                  <Icon name="close" size={16} />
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
              <Icon name="image" size={28} />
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
            <Icon name="close" size={20} />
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

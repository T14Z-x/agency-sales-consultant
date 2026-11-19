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

type MessageAttachment = {
  id: string;
  url: string;
  originalFilename: string;
};

type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  attachment?: MessageAttachment;
};

type SelectedImage = {
  file: File;
  previewUrl: string;
};

type AttachmentUploadResponse = {
  id: string;
  url: string;
  original_filename: string;
};

type LanguagePreference = 'auto' | 'en' | 'bn';
type InterfaceLanguage = 'en' | 'bn';
type SendStage = 'idle' | 'uploading' | 'working';
type Theme = 'light' | 'dark';

type ConversationResponse = {
  id: string;
  preferred_language: LanguagePreference;
};

type AssistantMessageResponse = {
  role: 'assistant';
  content: string;
};

type ApiErrorDetail = {
  message?: string;
};

type IconName =
  | 'calendar'
  | 'chat'
  | 'check'
  | 'chevron'
  | 'close'
  | 'copy'
  | 'file'
  | 'folder'
  | 'help'
  | 'image'
  | 'layers'
  | 'menu'
  | 'moon'
  | 'plus'
  | 'send'
  | 'shop'
  | 'sun'
  | 'website';

type Suggestion = {
  id: string;
  title: string;
  prompt: string;
  icon: IconName;
};

type ChatCopy = {
  agency: string;
  assistantLabel: string;
  auto: string;
  bangla: string;
  brandName: string;
  comingSoon: string;
  composerHint: string;
  composerHintImage: string;
  conversations: string;
  copied: string;
  copy: string;
  dropOverlay: string;
  dropZoneBody: string;
  dropZoneTitle: string;
  english: string;
  genericError: string;
  greeting: string;
  greetingSub: string;
  help: string;
  imageSizeError: string;
  imageStatuses: string[];
  imageTypeError: string;
  imageUploadError: string;
  languageLabel: string;
  menu: string;
  myProjects: string;
  newChat: string;
  navigation: string;
  placeholder: string;
  proposals: string;
  closePreview: string;
  removeImage: string;
  attachImage: string;
  send: string;
  sendError: string;
  startError: string;
  statusUploading: string;
  suggestionsLabel: string;
  suggestions: Suggestion[];
  switchToDark: string;
  switchToLight: string;
  textStatuses: string[];
  you: string;
};

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const chatCopy = {
  en: {
    agency: 'Website development agency',
    assistantLabel: 'Consultant',
    auto: 'Auto',
    bangla: 'বাংলা',
    brandName: 'AI Sales Consultant',
    comingSoon: 'Soon',
    composerHint: 'Enter to send · Shift + Enter for a new line',
    composerHintImage: 'Add a short note about your image, then send.',
    conversations: 'Conversations',
    copied: 'Copied',
    copy: 'Copy reply',
    dropOverlay: 'Drop your image to share it',
    dropZoneBody:
      'Drop an image here, paste it, or browse. I will look at it and tell you what I notice.',
    dropZoneTitle: 'Share a design or screenshot',
    english: 'English',
    genericError: 'Something went wrong. Please try again.',
    greeting: 'What are you looking to build?',
    greetingSub:
      'Tell me about your business and goals, or share a design you like. I will help you shape the website.',
    help: 'Help',
    imageSizeError: 'That image is larger than 5 MB. Please choose a smaller one.',
    imageStatuses: [
      'Looking at your image…',
      'Understanding the design…',
      'Putting my thoughts together…',
    ],
    imageTypeError: 'Please choose a PNG, JPEG, or WebP image.',
    imageUploadError: 'Could not upload the image. Please try again.',
    languageLabel: 'Reply language',
    menu: 'Open menu',
    myProjects: 'My Projects',
    newChat: 'New chat',
    navigation: 'Primary navigation',
    placeholder: 'Describe your business or ask a question…',
    proposals: 'Proposals',
    closePreview: 'Close image preview',
    removeImage: 'Remove image',
    attachImage: 'Attach an image',
    send: 'Send message',
    sendError: 'Could not send your message. Please try again.',
    startError: 'Could not start the conversation. Please try again.',
    statusUploading: 'Uploading your image…',
    suggestionsLabel: 'Start with a topic',
    suggestions: [
      {
        id: 'business-website',
        title: 'A business website',
        prompt:
          "I'd like to discuss a business website. What should we consider for my business?",
        icon: 'website',
      },
      {
        id: 'ecommerce-website',
        title: 'An online store',
        prompt:
          "I'd like to discuss an e-commerce website. What should we consider for my products and customers?",
        icon: 'shop',
      },
      {
        id: 'booking-website',
        title: 'Online bookings',
        prompt:
          "I'd like to discuss online bookings. What should we consider for my appointments or reservations?",
        icon: 'calendar',
      },
      {
        id: 'custom-web-app',
        title: 'A custom web app',
        prompt:
          "I'd like to discuss a custom web app. What should we consider about my business workflow?",
        icon: 'layers',
      },
    ],
    switchToDark: 'Switch to dark mode',
    switchToLight: 'Switch to light mode',
    textStatuses: [
      'Reading your message…',
      'Thinking it through…',
      'Putting my thoughts together…',
    ],
    you: 'You',
  },
  bn: {
    agency: 'ওয়েবসাইট ডেভেলপমেন্ট এজেন্সি',
    assistantLabel: 'কনসালট্যান্ট',
    auto: 'স্বয়ংক্রিয়',
    bangla: 'বাংলা',
    brandName: 'এআই সেলস কনসালট্যান্ট',
    comingSoon: 'শীঘ্রই',
    composerHint: 'পাঠাতে Enter · নতুন লাইনে Shift + Enter',
    composerHintImage: 'ছবি সম্পর্কে একটি ছোট বার্তা লিখে পাঠান।',
    conversations: 'কথোপকথন',
    copied: 'কপি হয়েছে',
    copy: 'উত্তর কপি করুন',
    dropOverlay: 'ছবিটি এখানে ছেড়ে দিন',
    dropZoneBody:
      'ছবি এখানে ফেলুন, পেস্ট করুন বা বেছে নিন। আমি দেখে বলব কী লক্ষ্য করছি।',
    dropZoneTitle: 'একটি ডিজাইন বা স্ক্রিনশট শেয়ার করুন',
    english: 'English',
    genericError: 'সমস্যা হয়েছে। আবার চেষ্টা করুন।',
    greeting: 'আপনি কী তৈরি করতে চান?',
    greetingSub:
      'আপনার ব্যবসা ও লক্ষ্য সম্পর্কে বলুন, অথবা পছন্দের একটি ডিজাইন শেয়ার করুন। ওয়েবসাইট গুছিয়ে নিতে সাহায্য করব।',
    help: 'সাহায্য',
    imageSizeError: 'ছবিটি ৫ MB-এর বেশি। ছোট একটি ছবি বেছে নিন।',
    imageStatuses: [
      'আপনার ছবি দেখছি…',
      'ডিজাইনটি বুঝছি…',
      'উত্তর গুছিয়ে নিচ্ছি…',
    ],
    imageTypeError: 'PNG, JPEG বা WebP ছবি বেছে নিন।',
    imageUploadError: 'ছবি আপলোড করা যায়নি। আবার চেষ্টা করুন।',
    languageLabel: 'উত্তরের ভাষা',
    menu: 'মেনু খুলুন',
    myProjects: 'আমার প্রজেক্ট',
    newChat: 'নতুন চ্যাট',
    navigation: 'প্রধান নেভিগেশন',
    placeholder: 'আপনার ব্যবসা সম্পর্কে লিখুন বা প্রশ্ন করুন…',
    proposals: 'প্রস্তাবনা',
    closePreview: 'ছবির প্রিভিউ বন্ধ করুন',
    removeImage: 'ছবি সরান',
    attachImage: 'ছবি যুক্ত করুন',
    send: 'বার্তা পাঠান',
    sendError: 'বার্তা পাঠানো যায়নি। আবার চেষ্টা করুন।',
    startError: 'কথোপকথন শুরু করা যায়নি। আবার চেষ্টা করুন।',
    statusUploading: 'ছবি আপলোড হচ্ছে…',
    suggestionsLabel: 'একটি বিষয় দিয়ে শুরু করুন',
    suggestions: [
      {
        id: 'business-website',
        title: 'বিজনেস ওয়েবসাইট',
        prompt:
          'আমি একটি বিজনেস ওয়েবসাইট নিয়ে আলোচনা করতে চাই। আমার ব্যবসার জন্য কী কী বিবেচনা করা উচিত?',
        icon: 'website',
      },
      {
        id: 'ecommerce-website',
        title: 'অনলাইন স্টোর',
        prompt:
          'আমি একটি ই-কমার্স ওয়েবসাইট নিয়ে আলোচনা করতে চাই। আমার পণ্য ও গ্রাহকদের জন্য কী বিবেচনা করা উচিত?',
        icon: 'shop',
      },
      {
        id: 'booking-website',
        title: 'অনলাইন বুকিং',
        prompt:
          'আমি অনলাইন বুকিং নিয়ে আলোচনা করতে চাই। অ্যাপয়েন্টমেন্ট বা রিজার্ভেশনের ক্ষেত্রে কী বিবেচনা করা উচিত?',
        icon: 'calendar',
      },
      {
        id: 'custom-web-app',
        title: 'কাস্টম ওয়েব অ্যাপ',
        prompt:
          'আমি একটি কাস্টম ওয়েব অ্যাপ নিয়ে আলোচনা করতে চাই। আমার ব্যবসার কাজের ধারা সম্পর্কে কী বিবেচনা করা উচিত?',
        icon: 'layers',
      },
    ],
    switchToDark: 'ডার্ক মোডে যান',
    switchToLight: 'লাইট মোডে যান',
    textStatuses: [
      'আপনার বার্তা পড়ছি…',
      'ভেবে দেখছি…',
      'উত্তর গুছিয়ে নিচ্ছি…',
    ],
    you: 'আপনি',
  },
} satisfies Record<InterfaceLanguage, ChatCopy>;

function getInterfaceLanguage(
  preference: LanguagePreference,
  text: string,
): InterfaceLanguage {
  if (preference === 'bn' || preference === 'en') {
    return preference;
  }
  return /[\u0980-\u09FF]/.test(text) ? 'bn' : 'en';
}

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

export default function Home() {
  const [languagePreference, setLanguagePreference] =
    useState<LanguagePreference>('auto');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(null);
  const [sending, setSending] = useState(false);
  const [sendStage, setSendStage] = useState<SendStage>('idle');
  const [sendingWithImage, setSendingWithImage] = useState(false);
  const [statusTick, setStatusTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [lightbox, setLightbox] = useState<MessageAttachment | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [theme, setTheme] = useState<Theme>('light');

  const pendingMessageId = useRef<string | null>(null);
  const pendingAttachment = useRef<MessageAttachment | null>(null);
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const firstNavRef = useRef<HTMLButtonElement>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const latestMessage = messages[messages.length - 1]?.content ?? '';
  const interfaceLanguage = getInterfaceLanguage(
    languagePreference,
    input || latestMessage,
  );
  const copy = chatCopy[interfaceLanguage];
  const isLanding = messages.length === 0;
  const canSend = !sending && input.trim().length > 0;

  const statusList = sendingWithImage ? copy.imageStatuses : copy.textStatuses;
  const statusText =
    sendStage === 'uploading'
      ? copy.statusUploading
      : statusList[Math.min(statusTick, statusList.length - 1)];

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
    if (sendStage !== 'working') {
      setStatusTick(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStatusTick((tick) => tick + 1);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [sendStage]);

  useEffect(() => {
    return () => {
      if (selectedImage) {
        URL.revokeObjectURL(selectedImage.previewUrl);
      }
    };
  }, [selectedImage]);

  useEffect(() => {
    const applied = document.documentElement.getAttribute('data-theme');
    setTheme(applied === 'dark' ? 'dark' : 'light');
  }, []);

  useEffect(() => {
    if (!copiedId) {
      return;
    }
    const timer = window.setTimeout(() => setCopiedId(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedId]);

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      localStorage.setItem('theme', next);
    } catch {
      // Storage can be unavailable (private mode); the choice still applies for this visit.
    }
  }

  function clearSelectedImage() {
    setSelectedImage(null);
    pendingAttachment.current = null;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function startNewChat() {
    if (sending) {
      return;
    }
    setConversationId(null);
    setMessages([]);
    setInput('');
    setError(null);
    pendingMessageId.current = null;
    clearSelectedImage();
    setSidebarOpen(false);
  }

  function acceptImageFile(file: File) {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
      setError(copy.imageTypeError);
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setError(copy.imageSizeError);
      return;
    }
    setError(null);
    pendingMessageId.current = null;
    pendingAttachment.current = null;
    setSelectedImage({ file, previewUrl: URL.createObjectURL(file) });
    textareaRef.current?.focus();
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
    pendingMessageId.current = null;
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

  async function submitMessage() {
    const content = input.trim();
    if (!content || sending) {
      return;
    }

    const turnLanguage = getInterfaceLanguage(languagePreference, content);
    const turnCopy = chatCopy[turnLanguage];
    const imageForTurn = selectedImage;
    const localMessageId = crypto.randomUUID();

    setMessages((current) => [
      ...current,
      {
        id: localMessageId,
        role: 'user',
        content,
        attachment: imageForTurn
          ? {
              id: 'local-preview',
              url: imageForTurn.previewUrl,
              originalFilename: imageForTurn.file.name,
            }
          : undefined,
      },
    ]);
    setSending(true);
    setSendingWithImage(imageForTurn !== null);
    setSendStage(
      imageForTurn !== null && pendingAttachment.current === null
        ? 'uploading'
        : 'working',
    );
    setError(null);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        const createResponse = await fetch(`${apiBaseUrl}/api/conversations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Website consultation',
            preferred_language: languagePreference,
          }),
        });
        if (!createResponse.ok) {
          throw new Error(turnCopy.startError);
        }
        const conversation: ConversationResponse = await createResponse.json();
        activeConversationId = conversation.id;
        setConversationId(activeConversationId);
      }

      let uploadedAttachment = pendingAttachment.current;
      if (imageForTurn && !uploadedAttachment) {
        const formData = new FormData();
        formData.append('file', imageForTurn.file);
        const uploadResponse = await fetch(
          `${apiBaseUrl}/api/conversations/${activeConversationId}/attachments`,
          { method: 'POST', body: formData },
        );
        if (!uploadResponse.ok) {
          const uploadError: { detail?: string } = await uploadResponse
            .json()
            .catch(() => ({}));
          throw new Error(
            typeof uploadError.detail === 'string'
              ? uploadError.detail
              : turnCopy.imageUploadError,
          );
        }
        const attachmentPayload: AttachmentUploadResponse =
          await uploadResponse.json();
        uploadedAttachment = {
          id: attachmentPayload.id,
          url: `${apiBaseUrl}${attachmentPayload.url}`,
          originalFilename: attachmentPayload.original_filename,
        };
        pendingAttachment.current = uploadedAttachment;
      }
      setSendStage('working');

      const clientMessageId = pendingMessageId.current ?? crypto.randomUUID();
      pendingMessageId.current = clientMessageId;
      const messageResponse = await fetch(
        `${apiBaseUrl}/api/conversations/${activeConversationId}/messages`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_message_id: clientMessageId,
            content,
            preferred_language: languagePreference,
            attachment_id: uploadedAttachment?.id ?? null,
          }),
        },
      );
      if (!messageResponse.ok) {
        const errorBody: { detail?: string | ApiErrorDetail } =
          await messageResponse.json().catch(() => ({}));
        if (typeof errorBody.detail === 'object' && errorBody.detail !== null) {
          throw new Error(errorBody.detail.message ?? turnCopy.sendError);
        }
        throw new Error(errorBody.detail ?? turnCopy.sendError);
      }

      const assistantMessage: AssistantMessageResponse =
        await messageResponse.json();
      pendingMessageId.current = null;
      const sentAttachment = uploadedAttachment ?? undefined;
      clearSelectedImage();
      setMessages((current) => [
        ...current.map((message) =>
          message.id === localMessageId
            ? { ...message, attachment: sentAttachment }
            : message,
        ),
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: assistantMessage.content,
        },
      ]);
      setInput('');
    } catch (requestError) {
      setMessages((current) =>
        current.filter((message) => message.id !== localMessageId),
      );
      setError(
        requestError instanceof Error
          ? requestError.message
          : turnCopy.genericError,
      );
    } finally {
      setSending(false);
      setSendStage('idle');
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

  const scanningLocalImage = sending && sendingWithImage;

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

        <nav aria-label="Consultation" className="nav">
          {(
            [
              ['chat', copy.conversations],
              ['folder', copy.myProjects],
              ['file', copy.proposals],
              ['help', copy.help],
            ] as [IconName, string][]
          ).map(([icon, label]) => (
            <button
              aria-label={`${label}, ${copy.comingSoon}`}
              className="nav-item"
              disabled
              key={label}
              type="button"
            >
              <Icon name={icon} size={18} />
              <span>{label}</span>
              <small>{copy.comingSoon}</small>
            </button>
          ))}
        </nav>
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
            aria-label={theme === 'dark' ? copy.switchToLight : copy.switchToDark}
            className="icon-button"
            onClick={toggleTheme}
            title={theme === 'dark' ? copy.switchToLight : copy.switchToDark}
            type="button"
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>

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

              <button
                className="dropzone"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                <span aria-hidden="true" className="dropzone-icon">
                  <Icon name="image" size={22} />
                </span>
                <span className="dropzone-text">
                  <strong>{copy.dropZoneTitle}</strong>
                  <span>{copy.dropZoneBody}</span>
                </span>
              </button>

              <p className="suggestions-label">{copy.suggestionsLabel}</p>
              <div className="suggestions">
                {copy.suggestions.map((suggestion) => (
                  <button
                    className="chip"
                    disabled={sending}
                    key={suggestion.id}
                    onClick={() => selectSuggestion(suggestion.prompt)}
                    type="button"
                  >
                    <Icon name={suggestion.icon} size={18} />
                    <span>{suggestion.title}</span>
                  </button>
                ))}
              </div>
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
                    <p className="message-text">{message.content}</p>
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
                  pendingMessageId.current = null;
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
              : copy.composerHint}
          </p>
        </footer>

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

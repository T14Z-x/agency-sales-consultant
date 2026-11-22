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
  messages?: Array<{
    id: string;
    role: 'assistant' | 'user';
    content: string;
    attachment?: {
      id: string;
      url: string;
      original_filename: string;
    } | null;
  }>;
};

type RecentChat = {
  id: string;
  title: string;
  updatedAt: string;
};

type AssistantMessageResponse = {
  role: 'assistant';
  content: string;
  handoff_suggested?: boolean;
  handoff_id?: string | null;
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
  | 'spark'
  | 'sun'
  | 'website';

type Suggestion = {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: IconName;
};

type ChatCopy = {
  agency: string;
  assistantLabel: string;
  auto: string;
  bangla: string;
  brandName: string;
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
  handoffSub: string;
  handoffTitle: string;
  imageSizeError: string;
  imageStatuses: string[];
  imageTypeError: string;
  imageUploadError: string;
  languageLabel: string;
  menu: string;
  newChat: string;
  navigation: string;
  placeholder: string;
  recentChats: string;
  recentChatsEmpty: string;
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
  talkToTeam: string;
  textStatuses: string[];
  you: string;
};

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';
const RECENT_CHATS_STORAGE_KEY = 'ai_sales_recent_chats';
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const chatCopy = {
  en: {
    agency: 'Creative, Digital & AI Agency',
    assistantLabel: 'Consultant',
    auto: 'Auto',
    bangla: 'বাংলা',
    brandName: 'AI Sales Consultant',
    composerHint: 'Enter to send · Shift + Enter for a new line',
    composerHintImage: 'Add a short note about your image, then send.',
    conversations: 'Conversations',
    copied: 'Copied',
    copy: 'Copy reply',
    dropOverlay: 'Drop your image to share it',
    dropZoneBody:
      'Drop a design, ad creative, or screenshot here, paste it, or browse.',
    dropZoneTitle: 'Have a visual reference? Share an image',
    english: 'English',
    genericError: 'Something went wrong. Please try again.',
    greeting: 'What are you looking to build or grow?',
    greetingSub:
      'Tell me about your business and goals across branding, marketing, websites, software, or AI automation.',
    handoffSub:
      'Leave your email or WhatsApp/phone and our team will review this conversation and follow up.',
    handoffTitle: 'Connect with our team',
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
    newChat: 'New chat',
    navigation: 'Primary navigation',
    placeholder: 'Tell me about your business, goals, or project…',
    recentChats: 'Recent chats',
    recentChatsEmpty: 'Your recent consultations on this browser will appear here.',
    closePreview: 'Close image preview',
    removeImage: 'Remove image',
    attachImage: 'Attach an image',
    send: 'Send message',
    sendError: 'Could not send your message. Please try again.',
    startError: 'Could not start the conversation. Please try again.',
    statusUploading: 'Uploading your image…',
    suggestionsLabel: 'Explore our 4 studios',
    suggestions: [
      {
        id: 'brand-creative',
        title: 'Brand & Design',
        description: 'Identity systems, UI/UX, social & ad creatives',
        prompt:
          "I'm looking for branding, UI/UX design, or creative assets. What should we consider for my business?",
        icon: 'spark',
      },
      {
        id: 'digital-growth',
        title: 'Growth & Marketing',
        description: 'Meta/Google ads, content strategy & SEO',
        prompt:
          "I want to grow with Meta/Google ads, social media, or SEO. How should we plan this?",
        icon: 'shop',
      },
      {
        id: 'tech-products',
        title: 'Web, Apps & CRM',
        description: 'Business sites, e-commerce, web apps & CRM/ERP',
        prompt:
          "I need a website, e-commerce store, custom web app, or CRM/ERP system. What should we scope first?",
        icon: 'website',
      },
      {
        id: 'ai-automation',
        title: 'AI & Automation',
        description: 'AI sales agents, chatbots & n8n/Make workflows',
        prompt:
          "I'd like to explore AI chatbots, lead qualification agents, or workflow automation (n8n/Make).",
        icon: 'layers',
      },
    ],
    switchToDark: 'Switch to dark mode',
    switchToLight: 'Switch to light mode',
    talkToTeam: 'Talk to team',
    textStatuses: [
      'Reading your message…',
      'Thinking it through…',
      'Putting my thoughts together…',
    ],
    you: 'You',
  },
  bn: {
    agency: 'ক্রিয়েটিভ, ডিজিটাল ও এআই এজেন্সি',
    assistantLabel: 'কনসালট্যান্ট',
    auto: 'স্বয়ংক্রিয়',
    bangla: 'বাংলা',
    brandName: 'এআই সেলস কনসালট্যান্ট',
    composerHint: 'পাঠাতে Enter · নতুন লাইনে Shift + Enter',
    composerHintImage: 'ছবি সম্পর্কে একটি ছোট বার্তা লিখে পাঠান।',
    conversations: 'কথোপকথন',
    copied: 'কপি হয়েছে',
    copy: 'উত্তর কপি করুন',
    dropOverlay: 'ছবিটি এখানে ছেড়ে দিন',
    dropZoneBody:
      'ডিজাইন, অ্যাড ক্রিয়েটিভ বা স্ক্রিনশট এখানে ফেলুন, পেস্ট করুন বা বেছে নিন।',
    dropZoneTitle: 'কোনো ভিজ্যুয়াল রেফারেন্স থাকলে ছবি শেয়ার করুন',
    english: 'English',
    genericError: 'সমস্যা হয়েছে। আবার চেষ্টা করুন।',
    greeting: 'আপনার ব্যবসা নিয়ে কী তৈরি বা বাড়াতে চান?',
    greetingSub:
      'ব্র্যান্ডিং, মার্কেটিং, ওয়েবসাইট, সফটওয়্যার বা এআই অটোমেশন—আপনার লক্ষ্য সম্পর্কে বলুন, আমি গুছিয়ে নিতে সাহায্য করব।',
    handoffSub:
      'আপনার ইমেইল বা WhatsApp/ফোন নম্বর দিন—আমাদের টিম কথোপকথনটি দেখে আপনার সাথে যোগাযোগ করবে।',
    handoffTitle: 'আমাদের টিমের সাথে কথা বলুন',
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
    newChat: 'নতুন চ্যাট',
    navigation: 'প্রধান নেভিগেশন',
    placeholder: 'আপনার ব্যবসা, লক্ষ্য বা প্রজেক্ট সম্পর্কে লিখুন…',
    recentChats: 'সাম্প্রতিক চ্যাট',
    recentChatsEmpty: 'এই ব্রাউজারে আপনার সাম্প্রতিক কথোপকথন এখানে দেখা যাবে।',
    closePreview: 'ছবির প্রিভিউ বন্ধ করুন',
    removeImage: 'ছবি সরান',
    attachImage: 'ছবি যুক্ত করুন',
    send: 'বার্তা পাঠান',
    sendError: 'বার্তা পাঠানো যায়নি। আবার চেষ্টা করুন।',
    startError: 'কথোপকথন শুরু করা যায়নি। আবার চেষ্টা করুন।',
    statusUploading: 'ছবি আপলোড হচ্ছে…',
    suggestionsLabel: 'আমাদের ৪টি স্টুডিও দেখুন',
    suggestions: [
      {
        id: 'brand-creative',
        title: 'ব্র্যান্ড ও ডিজাইন',
        description: 'ব্র্যান্ড আইডেন্টিটি, UI/UX এবং ক্রিয়েটিভ অ্যাসেট',
        prompt:
          'আমি ব্র্যান্ডিং, UI/UX ডিজাইন বা ক্রিয়েটিভ অ্যাসেট নিয়ে আলোচনা করতে চাই। আমার ব্যবসার জন্য কী বিবেচনা করা উচিত?',
        icon: 'spark',
      },
      {
        id: 'digital-growth',
        title: 'গ্রোথ ও মার্কেটিং',
        description: 'Meta/Google অ্যাড, সোশ্যাল মিডিয়া ও SEO',
        prompt:
          'আমি Meta/Google অ্যাড, সোশ্যাল মিডিয়া বা SEO নিয়ে কাজ করতে চাই। কীভাবে পরিকল্পনা করা উচিত?',
        icon: 'shop',
      },
      {
        id: 'tech-products',
        title: 'ওয়েব, অ্যাপ ও CRM',
        description: 'ওয়েবসাইট, ই-কমার্স, ওয়েব অ্যাপ ও CRM/ERP',
        prompt:
          'আমার একটি ওয়েবসাইট, ই-কমার্স স্টোর, কাস্টম ওয়েব অ্যাপ বা CRM/ERP দরকার। শুরুতে কী কী ঠিক করা উচিত?',
        icon: 'website',
      },
      {
        id: 'ai-automation',
        title: 'এআই ও অটোমেশন',
        description: 'AI চ্যাটবট, সেলস এজেন্ট ও n8n/Make অটোমেশন',
        prompt:
          'আমি AI চ্যাটবট, সেলস এজেন্ট বা ওয়ার্কফ্লো অটোমেশন (n8n/Make) নিয়ে আলোচনা করতে চাই।',
        icon: 'layers',
      },
    ],
    switchToDark: 'ডার্ক মোডে যান',
    switchToLight: 'লাইট মোডে যান',
    talkToTeam: 'টিমের সাথে কথা বলুন',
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
  const [showHandoffForm, setShowHandoffForm] = useState(false);
  const [handoffSubmitted, setHandoffSubmitted] = useState(false);
  const [handoffName, setHandoffName] = useState('');
  const [handoffEmail, setHandoffEmail] = useState('');
  const [handoffPhone, setHandoffPhone] = useState('');
  const [handoffConsent, setHandoffConsent] = useState(false);
  const [handoffSaving, setHandoffSaving] = useState(false);
  const [policyVersion, setPolicyVersion] = useState('privacy_policy_v1');
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [privacyNoticeMsg, setPrivacyNoticeMsg] = useState<string | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [aiConsentWithdrawn, setAiConsentWithdrawn] = useState(false);
  const [recentChats, setRecentChats] = useState<RecentChat[]>([]);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);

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
    void fetch(`${apiBaseUrl}/api/privacy/policy`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { policy_version?: string } | null) => {
        if (data?.policy_version) {
          setPolicyVersion(data.policy_version);
        }
      })
      .catch(() => undefined);
  }, []);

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

  async function openRecentChat(id: string) {
    if (sending || loadingChatId) return;
    setLoadingChatId(id);
    setError(null);
    try {
      const response = await fetch(`${apiBaseUrl}/api/conversations/${id}`, {
        credentials: 'include',
      });
      if (!response.ok) {
        if (
          response.status === 401 ||
          response.status === 403 ||
          response.status === 404
        ) {
          setRecentChats((current) => {
            const next = current.filter((item) => item.id !== id);
            try {
              localStorage.setItem(
                RECENT_CHATS_STORAGE_KEY,
                JSON.stringify(next),
              );
            } catch {
              // Ignore
            }
            return next;
          });
          if (response.status === 401 || response.status === 403) {
            throw new Error(
              interfaceLanguage === 'bn'
                ? 'এই সেশনের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে নতুন চ্যাট শুরু করুন।'
                : 'This chat session has expired. Please start a new chat.',
            );
          }
        }
        throw new Error(copy.genericError);
      }
      const data: ConversationResponse = await response.json();
      setConversationId(data.id);
      setLanguagePreference(data.preferred_language ?? 'auto');
      setMessages(
        (data.messages ?? []).map((msg) => ({
          id: msg.id,
          role: msg.role,
          content: msg.content,
          attachment: msg.attachment
            ? {
                id: msg.attachment.id,
                url: `${apiBaseUrl}${msg.attachment.url}`,
                originalFilename: msg.attachment.original_filename,
              }
            : undefined,
        })),
      );
      setShowHandoffForm(false);
      setHandoffSubmitted(false);
      setSidebarOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.genericError);
    } finally {
      setLoadingChatId(null);
    }
  }

  async function openHandoffManually() {
    setSidebarOpen(false);
    setError(null);
    if (!conversationId) {
      try {
        let res = await fetch(`${apiBaseUrl}/api/conversations`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preferred_language: languagePreference }),
        });
        if (res.status === 401) {
          res = await fetch(`${apiBaseUrl}/api/conversations`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ preferred_language: languagePreference }),
          });
        }
        if (!res.ok) throw new Error(copy.startError);
        const created: ConversationResponse = await res.json();
        setConversationId(created.id);
        saveRecentChat(created.id, copy.talkToTeam);
        setMessages([
          {
            id: crypto.randomUUID(),
            role: 'assistant',
            content:
              interfaceLanguage === 'bn'
                ? 'অবশ্যই! নিচের ফর্মে আপনার নাম ও যোগাযোগের তথ্য দিলে আমাদের টিম আপনার সাথে যোগাযোগ করবে।'
                : 'Of course! Share your contact details below and our team will follow up with you shortly.',
          },
        ]);
      } catch (err) {
        setError(err instanceof Error ? err.message : copy.startError);
        return;
      }
    }
    setHandoffSubmitted(false);
    setShowHandoffForm(true);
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
    setShowHandoffForm(false);
    setHandoffSubmitted(false);
    setHandoffName('');
    setHandoffEmail('');
    setHandoffPhone('');
    setHandoffConsent(false);
    setAiConsentWithdrawn(false);
    setPrivacyNoticeMsg(null);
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
        let createResponse = await fetch(`${apiBaseUrl}/api/conversations`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: 'Website consultation',
            preferred_language: languagePreference,
          }),
        });
        if (createResponse.status === 401) {
          createResponse = await fetch(`${apiBaseUrl}/api/conversations`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: 'Website consultation',
              preferred_language: languagePreference,
            }),
          });
        }
        if (!createResponse.ok) {
          if (createResponse.status === 429) {
            const retryAfter = createResponse.headers.get('Retry-After');
            throw new Error(
              interfaceLanguage === 'bn'
                ? `অনেকগুলো অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ${retryAfter ?? 'কিছু'} সেকেন্ড পরে আবার চেষ্টা করুন।`
                : `Too many requests. Please wait ${retryAfter ?? 'a few'} seconds before trying again.`,
            );
          }
          throw new Error(turnCopy.startError);
        }
        const conversation: ConversationResponse = await createResponse.json();
        activeConversationId = conversation.id;
        setConversationId(activeConversationId);
        saveRecentChat(activeConversationId, content);
      } else {
        saveRecentChat(activeConversationId, content);
      }

      let uploadedAttachment = pendingAttachment.current;
      if (imageForTurn && !uploadedAttachment) {
        const formData = new FormData();
        formData.append('file', imageForTurn.file);
        const uploadResponse = await fetch(
          `${apiBaseUrl}/api/conversations/${activeConversationId}/attachments`,
          { method: 'POST', body: formData, credentials: 'include' },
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
          credentials: 'include',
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
        if (messageResponse.status === 429) {
          const retryAfter = messageResponse.headers.get('Retry-After');
          throw new Error(
            interfaceLanguage === 'bn'
              ? `আপনি খুব দ্রুত বার্তা পাঠাচ্ছেন। অনুগ্রহ করে ${retryAfter ?? 'কিছু'} সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।`
              : `You are sending messages too quickly. Please try again in ${retryAfter ?? 'a few'} seconds.`,
          );
        }
        const errorBody: { detail?: string | { message?: string; code?: string } } =
          await messageResponse.json().catch(() => ({}));
        if (typeof errorBody.detail === 'object' && errorBody.detail !== null) {
          if (errorBody.detail.code === 'ai_consent_withdrawn') {
            setAiConsentWithdrawn(true);
          }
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
      if (assistantMessage.handoff_suggested && !handoffSubmitted) {
        setShowHandoffForm(true);
      }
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

  async function handleHandoffSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !conversationId ||
      !handoffConsent ||
      (!handoffEmail.trim() && !handoffPhone.trim())
    ) {
      return;
    }
    setHandoffSaving(true);
    setError(null);
    try {
      const response = await fetch(
        `${apiBaseUrl}/api/conversations/${conversationId}/handoff`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: 'human_requested',
            contact_name: handoffName.trim() || null,
            contact_email: handoffEmail.trim() || null,
            contact_phone: handoffPhone.trim() || null,
            follow_up_consent: handoffConsent,
            policy_version: policyVersion,
          }),
        },
      );
      if (!response.ok) {
        throw new Error(copy.sendError);
      }
      setHandoffSubmitted(true);
      setShowHandoffForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.genericError);
    } finally {
      setHandoffSaving(false);
    }
  }

  async function toggleAiConsent(nextState: 'granted' | 'withdrawn') {
    if (!conversationId || privacyBusy) return;
    setPrivacyBusy(true);
    setError(null);
    setPrivacyNoticeMsg(null);
    try {
      const res = await fetch(
        `${apiBaseUrl}/api/conversations/${conversationId}/consent`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            purpose: 'chat_ai_processing',
            state: nextState,
            policy_version: policyVersion,
            source: 'chat_ui',
          }),
        },
      );
      if (!res.ok) {
        throw new Error(copy.genericError);
      }
      setAiConsentWithdrawn(nextState === 'withdrawn');
      setPrivacyNoticeMsg(
        nextState === 'withdrawn'
          ? interfaceLanguage === 'bn'
            ? 'এই কথোপকথনের জন্য AI প্রক্রিয়াকরণ বন্ধ করা হয়েছে। আপনি চাইলে পুনরায় চালু করতে পারেন বা আমাদের টিমের সাথে কথা বলতে পারেন।'
            : 'AI processing is now disabled for this chat. You can re-enable it anytime or request a follow-up from our team.'
          : interfaceLanguage === 'bn'
            ? 'AI প্রক্রিয়াকরণ পুনরায় চালু হয়েছে।'
            : 'AI processing has been re-enabled for this conversation.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.genericError);
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handleExportChat() {
    if (!conversationId || privacyBusy) return;
    setPrivacyBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `${apiBaseUrl}/api/conversations/${conversationId}/export`,
        { credentials: 'include' },
      );
      if (!res.ok) {
        throw new Error(
          res.status === 401 || res.status === 404
            ? interfaceLanguage === 'bn'
              ? 'সেশনের মেয়াদ শেষ হয়েছে।'
              : 'Session expired or conversation unavailable.'
            : copy.genericError,
        );
      }
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `consultation-${conversationId}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.genericError);
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function handleDeleteMyData() {
    if (!conversationId || privacyBusy) return;
    setPrivacyBusy(true);
    setError(null);
    setPrivacyNoticeMsg(null);
    try {
      const res = await fetch(
        `${apiBaseUrl}/api/conversations/${conversationId}/privacy-request`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ request_type: 'delete' }),
        },
      );
      if (!res.ok) {
        throw new Error(copy.genericError);
      }
      const payload: { outcome?: string; message?: string } = await res.json();
      if (payload.outcome === 'deleted_immediately') {
        const deletedId = conversationId;
        setRecentChats((current) => {
          const next = current.filter((item) => item.id !== deletedId);
          try {
            localStorage.setItem(RECENT_CHATS_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore
          }
          return next;
        });
        startNewChat();
        setPrivacyNoticeMsg(
          interfaceLanguage === 'bn'
            ? 'আপনার কথোপকথন ও সংশ্লিষ্ট ফাইলগুলো মুছে ফেলা হয়েছে।'
            : payload.message ?? 'Your conversation and associated files have been deleted.',
        );
      } else {
        setPrivacyNoticeMsg(
          interfaceLanguage === 'bn'
            ? 'আপনার ডেটা মুছে ফেলার অনুরোধ আমাদের টিমের পর্যালোচনার জন্য জমা হয়েছে।'
            : payload.message ?? 'Your deletion request has been submitted for team review.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.genericError);
    } finally {
      setPrivacyBusy(false);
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

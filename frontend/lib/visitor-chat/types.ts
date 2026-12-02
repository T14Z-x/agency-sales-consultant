export type MessageAttachment = {
  id: string;
  url: string;
  originalFilename: string;
};

export type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  content: string;
  attachment?: MessageAttachment;
};

export type SelectedImage = {
  file: File;
  previewUrl: string;
};

export type AttachmentUploadResponse = {
  id: string;
  url: string;
  original_filename: string;
};

export type LanguagePreference = 'auto' | 'en' | 'bn';
export type InterfaceLanguage = 'en' | 'bn';
export type SendStage = 'idle' | 'uploading' | 'working';
export type Theme = 'light' | 'dark';

export type ConversationResponse = {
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

export type RecentChat = {
  id: string;
  title: string;
  updatedAt: string;
};

export type AssistantMessageResponse = {
  id?: string;
  role: 'assistant';
  content: string;
  handoff_suggested?: boolean;
  handoff_id?: string | null;
};

export type ApiErrorDetail = {
  message?: string;
};

export type IconName =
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

export type Suggestion = {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: IconName;
};

export type ChatCopy = {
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
  networkError: string;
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
  statusWaitingInProgress: string;
  inProgressTimeoutError: string;
  suggestionsLabel: string;
  suggestions: Suggestion[];
  switchToDark: string;
  switchToLight: string;
  talkToTeam: string;
  textStatuses: string[];
  you: string;
};

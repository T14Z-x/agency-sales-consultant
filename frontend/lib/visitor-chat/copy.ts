import type {
  ChatCopy,
  InterfaceLanguage,
  LanguagePreference,
} from './types';

export const chatCopy = {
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
    networkError:
      'Unable to reach our server right now. Please check your connection and try again.',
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
    statusWaitingInProgress:
      'Still finishing your previous reply… Checking again shortly.',
    inProgressTimeoutError:
      'Your message is still being processed. Please wait a moment and try again.',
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
    networkError:
      'এই মুহূর্তে সার্ভারের সাথে সংযোগ করা যাচ্ছে না। আপনার ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।',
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
    statusWaitingInProgress:
      'আপনার আগের উত্তরটি এখনো তৈরি হচ্ছে… কিছুক্ষণের মধ্যে আবার দেখা হচ্ছে।',
    inProgressTimeoutError:
      'আপনার বার্তাটি এখনো প্রক্রিয়াকরণ হচ্ছে। অনুগ্রহ করে একটু অপেক্ষা করে আবার চেষ্টা করুন।',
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

export function getInterfaceLanguage(
  preference: LanguagePreference,
  text: string,
): InterfaceLanguage {
  if (preference === 'bn' || preference === 'en') {
    return preference;
  }
  return /[\u0980-\u09FF]/.test(text) ? 'bn' : 'en';
}

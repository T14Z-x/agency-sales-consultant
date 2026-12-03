'use client';

import { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_VISITOR_API_BASE_URL,
  VisitorApiError,
  createVisitorConversation,
  exportVisitorConversation,
  fetchPrivacyPolicy,
  fetchVisitorConversation,
  requestVisitorDataDeletion,
  sendVisitorMessage,
  submitVisitorHandoff,
  updateVisitorConsent,
  uploadVisitorAttachment,
} from './api';
import { chatCopy, getInterfaceLanguage } from './copy';
import type {
  ChatMessage,
  LanguagePreference,
  MessageAttachment,
  SelectedImage,
  SendStage,
} from './types';

export const MAX_VISITOR_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_VISITOR_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);
export const MAX_IN_PROGRESS_RETRIES = 4;
export const DEFAULT_IN_PROGRESS_RETRY_AFTER_SECONDS = 3;
export const MIN_IN_PROGRESS_RETRY_MS = 1000;
export const MAX_IN_PROGRESS_RETRY_MS = 15000;

export function parseRetryAfterMs(retryAfter?: string | null): number {
  if (retryAfter) {
    const parsedSeconds = Number(retryAfter.trim());
    if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
      return Math.min(
        MAX_IN_PROGRESS_RETRY_MS,
        Math.max(MIN_IN_PROGRESS_RETRY_MS, Math.round(parsedSeconds * 1000)),
      );
    }
  }
  return DEFAULT_IN_PROGRESS_RETRY_AFTER_SECONDS * 1000;
}

function isMessageInProgressError(err: unknown): err is VisitorApiError {
  return (
    err instanceof VisitorApiError &&
    err.status === 409 &&
    err.code === 'message_in_progress'
  );
}

export function isNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  if (err.name === 'AbortError' || err instanceof VisitorApiError) {
    return false;
  }
  const message = err.message.toLowerCase();
  return (
    err instanceof TypeError ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('load failed') ||
    message.includes('network request failed')
  );
}

export type UseVisitorChatOptions = {
  apiBaseUrl?: string;
  onConversationUsed?: (conversationId: string, previewText: string) => void;
  onConversationUnavailable?: (conversationId: string) => void;
  onImageCleared?: () => void;
};

export function useVisitorChat(options: UseVisitorChatOptions = {}) {
  const {
    apiBaseUrl = DEFAULT_VISITOR_API_BASE_URL,
    onConversationUsed,
    onConversationUnavailable,
    onImageCleared,
  } = options;

  const [languagePreference, setLanguagePreference] =
    useState<LanguagePreference>('auto');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [selectedImage, setSelectedImage] = useState<SelectedImage | null>(null);
  const [sending, setSending] = useState(false);
  const [sendStage, setSendStage] = useState<SendStage>('idle');
  const [sendingWithImage, setSendingWithImage] = useState(false);
  const [waitingForInProgress, setWaitingForInProgress] = useState(false);
  const [statusTick, setStatusTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [showHandoffForm, setShowHandoffForm] = useState(false);
  const [handoffSubmitted, setHandoffSubmitted] = useState(false);
  const [handoffName, setHandoffName] = useState('');
  const [handoffEmail, setHandoffEmail] = useState('');
  const [handoffPhone, setHandoffPhone] = useState('');
  const [handoffConsent, setHandoffConsent] = useState(false);
  const [handoffSaving, setHandoffSaving] = useState(false);

  const [policyVersion, setPolicyVersion] = useState('privacy_policy_v1');
  const [privacyNoticeMsg, setPrivacyNoticeMsg] = useState<string | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [aiConsentWithdrawn, setAiConsentWithdrawn] = useState(false);

  const pendingMessageId = useRef<string | null>(null);
  const pendingAttachment = useRef<MessageAttachment | null>(null);
  const activeRunIdRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const retryCancelRef = useRef<(() => void) | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const latestMessage = messages[messages.length - 1]?.content ?? '';
  const interfaceLanguage = getInterfaceLanguage(
    languagePreference,
    input || latestMessage,
  );
  const copy = chatCopy[interfaceLanguage];
  const canSend = !sending && input.trim().length > 0;

  const statusList = sendingWithImage ? copy.imageStatuses : copy.textStatuses;
  const statusText = waitingForInProgress
    ? copy.statusWaitingInProgress
    : sendStage === 'uploading'
      ? copy.statusUploading
      : statusList[Math.min(statusTick, statusList.length - 1)];
  const scanningLocalImage = sending && sendingWithImage;

  function cancelPendingSend() {
    activeRunIdRef.current += 1;
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (retryCancelRef.current !== null) {
      const cancel = retryCancelRef.current;
      retryCancelRef.current = null;
      cancel();
    }
    if (abortControllerRef.current !== null) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }

  function waitForRetryDelay(delayMs: number, runId: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (activeRunIdRef.current !== runId) {
        resolve(false);
        return;
      }
      const finish = (completed: boolean) => {
        retryTimerRef.current = null;
        retryCancelRef.current = null;
        resolve(completed && activeRunIdRef.current === runId);
      };
      retryCancelRef.current = () => finish(false);
      retryTimerRef.current = window.setTimeout(() => finish(true), delayMs);
    });
  }

  useEffect(() => {
    return () => {
      cancelPendingSend();
    };
  }, []);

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
    void fetchPrivacyPolicy(apiBaseUrl)
      .then((data) => {
        if (data?.policy_version) {
          setPolicyVersion(data.policy_version);
        }
      })
      .catch(() => undefined);
  }, [apiBaseUrl]);

  function clearSelectedImage() {
    setSelectedImage(null);
    pendingAttachment.current = null;
    onImageCleared?.();
  }

  function clearPendingMessageId() {
    pendingMessageId.current = null;
  }

  function startNewChat() {
    if (sending) {
      return false;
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
    return true;
  }

  function acceptImageFile(file: File): boolean {
    if (!ALLOWED_VISITOR_IMAGE_MIME_TYPES.has(file.type)) {
      setError(copy.imageTypeError);
      return false;
    }
    if (file.size > MAX_VISITOR_UPLOAD_BYTES) {
      setError(copy.imageSizeError);
      return false;
    }
    setError(null);
    pendingMessageId.current = null;
    pendingAttachment.current = null;
    setSelectedImage({ file, previewUrl: URL.createObjectURL(file) });
    return true;
  }

  async function loadConversation(id: string): Promise<boolean> {
    cancelPendingSend();
    setSending(false);
    setSendStage('idle');
    setWaitingForInProgress(false);
    pendingMessageId.current = null;
    pendingAttachment.current = null;
    setError(null);
    try {
      const data = await fetchVisitorConversation(id, apiBaseUrl);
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
      return true;
    } catch (err) {
      if (
        err instanceof VisitorApiError &&
        (err.status === 401 || err.status === 403 || err.status === 404)
      ) {
        onConversationUnavailable?.(id);
        if (err.status === 401 || err.status === 403) {
          setError(
            interfaceLanguage === 'bn'
              ? 'এই সেশনের মেয়াদ শেষ হয়ে গেছে। অনুগ্রহ করে নতুন চ্যাট শুরু করুন।'
              : 'This chat session has expired. Please start a new chat.',
          );
          return false;
        }
      }
      setError(
        isNetworkError(err)
          ? copy.networkError
          : err instanceof VisitorApiError
            ? copy.genericError
            : err instanceof Error
              ? err.message
              : copy.genericError,
      );
      return false;
    }
  }

  async function openHandoffConversation(): Promise<boolean> {
    setError(null);
    if (!conversationId) {
      try {
        const created = await createVisitorConversation({
          preferredLanguage: languagePreference,
          apiBaseUrl,
        });
        setConversationId(created.id);
        onConversationUsed?.(created.id, copy.talkToTeam);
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
        setError(
          isNetworkError(err)
            ? copy.networkError
            : err instanceof VisitorApiError
              ? copy.startError
              : err instanceof Error
                ? err.message
                : copy.startError,
        );
        return false;
      }
    }
    setHandoffSubmitted(false);
    setShowHandoffForm(true);
    return true;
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
    const runId = activeRunIdRef.current + 1;
    activeRunIdRef.current = runId;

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
    setWaitingForInProgress(false);
    setSendStage(
      imageForTurn !== null && pendingAttachment.current === null
        ? 'uploading'
        : 'working',
    );
    setError(null);

    try {
      let activeConversationId = conversationId;
      if (!activeConversationId) {
        let conversation;
        try {
          conversation = await createVisitorConversation({
            title: 'Website consultation',
            preferredLanguage: languagePreference,
            apiBaseUrl,
          });
        } catch (createErr) {
          if (createErr instanceof VisitorApiError) {
            if (createErr.status === 429) {
              throw new Error(
                interfaceLanguage === 'bn'
                  ? `অনেকগুলো অনুরোধ পাঠানো হয়েছে। অনুগ্রহ করে ${createErr.retryAfter ?? 'কিছু'} সেকেন্ড পরে আবার চেষ্টা করুন।`
                  : `Too many requests. Please wait ${createErr.retryAfter ?? 'a few'} seconds before trying again.`,
              );
            }
            throw new Error(turnCopy.startError);
          }
          throw createErr;
        }
        if (activeRunIdRef.current !== runId) {
          return;
        }
        activeConversationId = conversation.id;
        setConversationId(activeConversationId);
        onConversationUsed?.(activeConversationId, content);
      } else {
        onConversationUsed?.(activeConversationId, content);
      }

      let uploadedAttachment = pendingAttachment.current;
      if (imageForTurn && !uploadedAttachment) {
        let attachmentPayload;
        try {
          attachmentPayload = await uploadVisitorAttachment({
            conversationId: activeConversationId,
            file: imageForTurn.file,
            apiBaseUrl,
          });
        } catch (uploadErr) {
          if (uploadErr instanceof VisitorApiError) {
            throw new Error(uploadErr.message || turnCopy.imageUploadError);
          }
          throw uploadErr;
        }
        if (activeRunIdRef.current !== runId) {
          return;
        }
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
      let assistantMessage;
      for (let retryCount = 0; ; retryCount += 1) {
        if (activeRunIdRef.current !== runId) {
          return;
        }
        const controller = new AbortController();
        abortControllerRef.current = controller;
        try {
          assistantMessage = await sendVisitorMessage({
            conversationId: activeConversationId,
            clientMessageId,
            content,
            preferredLanguage: languagePreference,
            attachmentId: uploadedAttachment?.id ?? null,
            apiBaseUrl,
            signal: controller.signal,
          });
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
          break;
        } catch (sendErr) {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
          if (activeRunIdRef.current !== runId) {
            return;
          }
          if (isMessageInProgressError(sendErr)) {
            if (retryCount >= MAX_IN_PROGRESS_RETRIES) {
              throw new Error(
                sendErr.message || turnCopy.inProgressTimeoutError,
              );
            }
            setWaitingForInProgress(true);
            const delayMs = parseRetryAfterMs(sendErr.retryAfter);
            const shouldContinue = await waitForRetryDelay(delayMs, runId);
            if (!shouldContinue) {
              return;
            }
            continue;
          }
          if (sendErr instanceof VisitorApiError) {
            if (sendErr.status === 429) {
              throw new Error(
                interfaceLanguage === 'bn'
                  ? `আপনি খুব দ্রুত বার্তা পাঠাচ্ছেন। অনুগ্রহ করে ${sendErr.retryAfter ?? 'কিছু'} সেকেন্ড অপেক্ষা করে আবার চেষ্টা করুন।`
                  : `You are sending messages too quickly. Please try again in ${sendErr.retryAfter ?? 'a few'} seconds.`,
              );
            }
            if (sendErr.code === 'ai_consent_withdrawn') {
              setAiConsentWithdrawn(true);
            }
            throw new Error(sendErr.message || turnCopy.sendError);
          }
          throw sendErr;
        }
      }
      if (activeRunIdRef.current !== runId) {
        return;
      }
      pendingMessageId.current = null;
      setWaitingForInProgress(false);
      const sentAttachment = uploadedAttachment ?? undefined;
      clearSelectedImage();
      const assistantId = assistantMessage.id ?? crypto.randomUUID();
      setMessages((current) => {
        const updated = current.map((message) =>
          message.id === localMessageId
            ? { ...message, attachment: sentAttachment }
            : message,
        );
        if (
          updated.some(
            (message) =>
              message.role === 'assistant' && message.id === assistantId,
          )
        ) {
          return updated;
        }
        return [
          ...updated,
          {
            id: assistantId,
            role: 'assistant',
            content: assistantMessage.content,
          },
        ];
      });
      if (assistantMessage.handoff_suggested && !handoffSubmitted) {
        setShowHandoffForm(true);
      }
      setInput('');
    } catch (requestError) {
      if (activeRunIdRef.current !== runId) {
        return;
      }
      setMessages((current) =>
        current.filter((message) => message.id !== localMessageId),
      );
      setError(
        isNetworkError(requestError)
          ? turnCopy.networkError
          : requestError instanceof Error
            ? requestError.message
            : turnCopy.genericError,
      );
    } finally {
      if (activeRunIdRef.current === runId) {
        setSending(false);
        setSendStage('idle');
        setWaitingForInProgress(false);
      }
    }
  }

  async function submitHandoff() {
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
      await submitVisitorHandoff({
        conversationId,
        reason: 'human_requested',
        contactName: handoffName.trim() || null,
        contactEmail: handoffEmail.trim() || null,
        contactPhone: handoffPhone.trim() || null,
        followUpConsent: handoffConsent,
        policyVersion,
        apiBaseUrl,
      });
      setHandoffSubmitted(true);
      setShowHandoffForm(false);
    } catch (err) {
      setError(
        isNetworkError(err)
          ? copy.networkError
          : err instanceof VisitorApiError
            ? copy.sendError
            : err instanceof Error
              ? err.message
              : copy.genericError,
      );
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
      await updateVisitorConsent({
        conversationId,
        state: nextState,
        policyVersion,
        purpose: 'chat_ai_processing',
        source: 'chat_ui',
        apiBaseUrl,
      });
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
      setError(
        isNetworkError(err)
          ? copy.networkError
          : err instanceof VisitorApiError
            ? copy.genericError
            : err instanceof Error
              ? err.message
              : copy.genericError,
      );
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function exportConversationData(): Promise<{
    conversationId: string;
    data: unknown;
  } | null> {
    if (!conversationId || privacyBusy) return null;
    setPrivacyBusy(true);
    setError(null);
    try {
      const data = await exportVisitorConversation(conversationId, apiBaseUrl);
      return { conversationId, data };
    } catch (err) {
      if (
        err instanceof VisitorApiError &&
        (err.status === 401 || err.status === 404)
      ) {
        setError(
          interfaceLanguage === 'bn'
            ? 'সেশনের মেয়াদ শেষ হয়েছে।'
            : 'Session expired or conversation unavailable.',
        );
      } else {
        setError(
          isNetworkError(err)
            ? copy.networkError
            : err instanceof VisitorApiError
              ? copy.genericError
              : err instanceof Error
                ? err.message
                : copy.genericError,
        );
      }
      return null;
    } finally {
      setPrivacyBusy(false);
    }
  }

  async function deleteConversationData(): Promise<string | null> {
    if (!conversationId || privacyBusy) return null;
    const targetConversationId = conversationId;
    setPrivacyBusy(true);
    setError(null);
    setPrivacyNoticeMsg(null);
    try {
      const payload = await requestVisitorDataDeletion(
        targetConversationId,
        apiBaseUrl,
      );
      if (payload.outcome === 'deleted_immediately') {
        startNewChat();
        setPrivacyNoticeMsg(
          interfaceLanguage === 'bn'
            ? 'আপনার কথোপকথন ও সংশ্লিষ্ট ফাইলগুলো মুছে ফেলা হয়েছে।'
            : payload.message ??
              'Your conversation and associated files have been deleted.',
        );
        return targetConversationId;
      }
      setPrivacyNoticeMsg(
        interfaceLanguage === 'bn'
          ? 'আপনার ডেটা মুছে ফেলার অনুরোধ আমাদের টিমের পর্যালোচনার জন্য জমা হয়েছে।'
          : payload.message ??
            'Your deletion request has been submitted for team review.',
      );
      return null;
    } catch (err) {
      setError(
        isNetworkError(err)
          ? copy.networkError
          : err instanceof Error
            ? err.message
            : copy.genericError,
      );
      return null;
    } finally {
      setPrivacyBusy(false);
    }
  }

  return {
    languagePreference,
    setLanguagePreference,
    conversationId,
    messages,
    input,
    setInput,
    selectedImage,
    sending,
    sendStage,
    sendingWithImage,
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
    startNewChat,
    acceptImageFile,
    loadConversation,
    openHandoffConversation,
    submitMessage,
    submitHandoff,
    toggleAiConsent,
    exportConversationData,
    deleteConversationData,
  };
}

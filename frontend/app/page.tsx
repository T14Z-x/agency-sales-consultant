'use client';

import { FormEvent, useRef, useState } from 'react';

type ChatMessage = {
  role: 'assistant' | 'user';
  content: string;
};

type LanguagePreference = 'auto' | 'en' | 'bn';
type InterfaceLanguage = 'en' | 'bn';

type ProcessingStep = {
  id: string;
  label: string;
  status: 'completed' | 'failed' | 'replayed';
  duration_ms: number | null;
};

type FlowStage = {
  id: string;
  category: string;
  title: string;
  description: string;
  traceIds: string[];
  position: string;
};

type ConversationResponse = {
  id: string;
  preferred_language: LanguagePreference;
};

type AssistantMessageResponse = {
  role: 'assistant';
  content: string;
  processing_trace: ProcessingStep[];
};

type ApiErrorDetail = {
  message?: string;
  processing_trace?: ProcessingStep[];
};

const flowStages: FlowStage[] = [
  {
    id: 'browser_submission',
    category: 'CLIENT',
    title: 'Website chat',
    description: 'On first send, the browser creates a conversation, then submits the message.',
    traceIds: ['request_validated'],
    position: 'node-browser',
  },
  {
    id: 'api_processing',
    category: 'API',
    title: 'FastAPI',
    description: 'Validates the message, resolves its conversation, and checks retries.',
    traceIds: [
      'request_validated',
      'conversation_loaded',
      'idempotency_check',
      'idempotency_replay',
    ],
    position: 'node-api',
  },
  {
    id: 'context_loaded',
    category: 'DATABASE',
    title: 'PostgreSQL',
    description: 'Loads recent conversation turns with their original roles.',
    traceIds: ['context_loaded'],
    position: 'node-context',
  },
  {
    id: 'reply_generated',
    category: 'MODEL',
    title: 'Gemini + validation',
    description:
      'Recent conversation text and assistant instructions go to Google Gemini. The API validates the structured reply.',
    traceIds: ['reply_generated'],
    position: 'node-gemini',
  },
  {
    id: 'turn_persisted',
    category: 'DATABASE',
    title: 'PostgreSQL',
    description: 'Saves the prospect message and successful assistant reply.',
    traceIds: ['turn_persisted'],
    position: 'node-save',
  },
  {
    id: 'response_sent',
    category: 'CLIENT',
    title: 'Website chat',
    description: 'Displays the validated reply returned by FastAPI.',
    traceIds: ['response_sent'],
    position: 'node-response',
  },
];

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000';

const chatCopy = {
  en: {
    eyebrow: 'Website consultation',
    heading: 'AI Sales Consultant',
    localPreview: 'Local preview',
    languageLabel: 'Reply language',
    auto: 'Auto',
    bangla: 'বাংলা',
    english: 'English',
    welcome: 'Welcome! Tell me about your business and what kind of website you need.',
    assistant: 'Assistant',
    you: 'You',
    sending: 'Sending...',
    placeholder: 'Type your message...',
    send: 'Send',
    startError: 'Could not start the conversation. Please try again.',
    sendError: 'Could not send your message. Please try again.',
    genericError: 'Something went wrong. Please try again.',
  },
  bn: {
    eyebrow: 'ওয়েবসাইট পরামর্শ',
    heading: 'এআই সেলস কনসালট্যান্ট',
    localPreview: 'লোকাল প্রিভিউ',
    languageLabel: 'উত্তরের ভাষা',
    auto: 'স্বয়ংক্রিয়',
    bangla: 'বাংলা',
    english: 'English',
    welcome: 'স্বাগতম! আপনার ব্যবসা এবং কী ধরনের ওয়েবসাইট প্রয়োজন তা বলুন।',
    assistant: 'সহকারী',
    you: 'আপনি',
    sending: 'পাঠানো হচ্ছে...',
    placeholder: 'আপনার বার্তা লিখুন...',
    send: 'পাঠান',
    startError: 'কথোপকথন শুরু করা যায়নি। আবার চেষ্টা করুন।',
    sendError: 'বার্তা পাঠানো যায়নি। আবার চেষ্টা করুন।',
    genericError: 'সমস্যা হয়েছে। আবার চেষ্টা করুন।',
  },
} satisfies Record<InterfaceLanguage, Record<string, string>>;

function getInterfaceLanguage(
  preference: LanguagePreference,
  text: string,
): InterfaceLanguage {
  if (preference === 'bn' || preference === 'en') {
    return preference;
  }
  return /[\u0980-\u09FF]/.test(text) ? 'bn' : 'en';
}

export default function Home() {
  const [languagePreference, setLanguagePreference] =
    useState<LanguagePreference>('auto');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: 'Welcome! Tell me about your business and what kind of website you need.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [processingTrace, setProcessingTrace] = useState<ProcessingStep[]>([]);
  const pendingMessageId = useRef<string | null>(null);
  const latestMessage = messages[messages.length - 1]?.content ?? '';
  const interfaceLanguage = getInterfaceLanguage(
    languagePreference,
    input || latestMessage,
  );
  const copy = chatCopy[interfaceLanguage];

  function getFlowStatus(stage: FlowStage) {
    if (stage.id === 'browser_submission') {
      return processingTrace.length || sending ? 'completed' : 'waiting';
    }

    const recordedSteps = processingTrace.filter((step) =>
      stage.traceIds.includes(step.id),
    );
    if (recordedSteps.some((step) => step.status === 'failed')) {
      return 'failed';
    }
    if (recordedSteps.some((step) => step.status === 'replayed')) {
      return 'replayed';
    }
    if (recordedSteps.length) {
      return 'completed';
    }
    return processingTrace.length ? 'not reached' : 'waiting';
  }

  function getFlowDuration(stage: FlowStage) {
    return processingTrace
      .filter((step) => stage.traceIds.includes(step.id))
      .reduce((duration, step) => duration + (step.duration_ms ?? 0), 0);
  }

  function getConnectionStatus(stepId: string) {
    const step = processingTrace.find((item) => item.id === stepId);
    if (step) {
      return step.status;
    }
    return processingTrace.length ? 'not-reached' : 'waiting';
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = input.trim();
    if (!content || sending) {
      return;
    }

    const turnLanguage = getInterfaceLanguage(languagePreference, content);
    const turnCopy = chatCopy[turnLanguage];
    setSending(true);
    setError(null);
    setProcessingTrace([]);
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
          }),
        },
      );
      if (!messageResponse.ok) {
        const errorBody: { detail?: string | ApiErrorDetail } = await messageResponse.json();
        if (typeof errorBody.detail === 'object' && errorBody.detail !== null) {
          setProcessingTrace(errorBody.detail.processing_trace ?? []);
          throw new Error(
            errorBody.detail.message ?? turnCopy.sendError,
          );
        }
        throw new Error(
          errorBody.detail ?? turnCopy.sendError,
        );
      }

      const assistantMessage: AssistantMessageResponse = await messageResponse.json();
      pendingMessageId.current = null;
      setProcessingTrace(assistantMessage.processing_trace);
      setMessages((currentMessages) => {
        const withLocalizedWelcome =
          currentMessages.length === 1 && currentMessages[0].role === 'assistant'
            ? [{ ...currentMessages[0], content: turnCopy.welcome }]
            : currentMessages;
        return [
          ...withLocalizedWelcome,
          { role: 'user', content },
          { role: 'assistant', content: assistantMessage.content },
        ];
      });
      setInput('');
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : turnCopy.genericError,
      );
    } finally {
      setSending(false);
    }
  }

  const hasFailedStep = processingTrace.some((step) => step.status === 'failed');
  const totalDuration = processingTrace.reduce(
    (duration, step) => duration + (step.duration_ms ?? 0),
    0,
  );

  return (
    <main className="workspace-shell">
      <section
        className="chat-panel"
        aria-label={copy.eyebrow}
        lang={interfaceLanguage}
      >
        <header className="chat-header">
          <div className="brand-lockup">
            <span aria-hidden="true" className="brand-mark">
              AI
            </span>
            <div>
              <p className="eyebrow">{copy.eyebrow}</p>
              <h1>{copy.heading}</h1>
            </div>
          </div>
          <div className="header-actions">
            <label className="language-control">
              <span>{copy.languageLabel}</span>
              <select
                aria-label={copy.languageLabel}
                onChange={(event) => {
                  const nextLanguage = event.target.value;
                  if (
                    nextLanguage === 'auto' ||
                    nextLanguage === 'en' ||
                    nextLanguage === 'bn'
                  ) {
                    setLanguagePreference(nextLanguage);
                    setMessages((currentMessages) => {
                      if (
                        currentMessages.length === 1 &&
                        currentMessages[0].role === 'assistant'
                      ) {
                        const nextInterfaceLanguage = getInterfaceLanguage(
                          nextLanguage,
                          input || latestMessage,
                        );
                        return [
                          {
                            ...currentMessages[0],
                            content: chatCopy[nextInterfaceLanguage].welcome,
                          },
                        ];
                      }
                      return currentMessages;
                    });
                  }
                }}
                value={languagePreference}
              >
                <option value="auto">{copy.auto}</option>
                <option value="bn">{copy.bangla}</option>
                <option value="en">{copy.english}</option>
              </select>
            </label>
            <span className="local-badge">{copy.localPreview}</span>
          </div>
        </header>

        <div className="message-list" aria-live="polite">
          {messages.map((message, index) => (
            <div key={`${message.role}-${index}`} className={`message ${message.role}`}>
              <span className="role">
                {message.role === 'assistant' ? copy.assistant : copy.you}
              </span>
              <p>{message.content}</p>
            </div>
          ))}
          {sending && (
            <p className="status-message" role="status">
              {copy.sending}
            </p>
          )}
          {error && (
            <p className="error-message" role="alert">
              {error}
            </p>
          )}
        </div>

        <form className="composer" onSubmit={handleSubmit}>
          <input
            aria-label={copy.placeholder}
            autoComplete="off"
            onChange={(event) => {
              const nextInput = event.target.value;
              pendingMessageId.current = null;
              setInput(nextInput);
              if (!conversationId) {
                setMessages((currentMessages) => {
                  if (
                    currentMessages.length === 1 &&
                    currentMessages[0].role === 'assistant'
                  ) {
                    const nextInterfaceLanguage = getInterfaceLanguage(
                      languagePreference,
                      nextInput,
                    );
                    return [
                      {
                        ...currentMessages[0],
                        content: chatCopy[nextInterfaceLanguage].welcome,
                      },
                    ];
                  }
                  return currentMessages;
                });
              }
            }}
            placeholder={copy.placeholder}
            value={input}
          />
          <button disabled={sending || !input.trim()} type="submit">
            {sending ? copy.sending : copy.send}
          </button>
        </form>
      </section>

      <section aria-label="Request processing flow" className="flow-panel">
        <header className="flow-header">
          <div>
            <p className="flow-kicker">FLOW / CURRENT REQUEST</p>
            <h2>Request processing</h2>
          </div>
          <span className={`run-badge ${sending ? 'running' : hasFailedStep ? 'failed' : processingTrace.length ? 'complete' : ''}`}>
            <span aria-hidden="true" className="run-dot" />
            {sending ? 'Running' : hasFailedStep ? 'Needs attention' : processingTrace.length ? 'Run complete' : 'Waiting for a run'}
          </span>
        </header>

        <div className="flow-meta">
          <p>
            Read-only execution view. The current app runs a fixed FastAPI flow;
            it is not an editable n8n workflow.
          </p>
          {processingTrace.length > 0 && (
            <span className="run-duration">{totalDuration.toFixed(1)} ms measured steps</span>
          )}
        </div>

        {sending && (
          <p className="flow-progress" role="status">
            Processing request. Stage results appear when the API responds.
          </p>
        )}

        <div className="flow-canvas-viewport">
          <div className="flow-canvas">
            <svg
              aria-hidden="true"
              className="flow-connectors"
              preserveAspectRatio="none"
              viewBox="0 0 660 500"
            >
              <defs>
                <marker
                  id="flow-arrow"
                  markerHeight="8"
                  markerWidth="8"
                  orient="auto"
                  refX="6"
                  refY="4"
                >
                  <path d="M0 0 L8 4 L0 8 z" />
                </marker>
              </defs>
              <path className={`flow-edge ${getConnectionStatus('request_validated')}`} d="M280 100 H380" markerEnd="url(#flow-arrow)" />
              <path className={`flow-edge ${getConnectionStatus('context_loaded')}`} d="M510 150 V200" markerEnd="url(#flow-arrow)" />
              <path className={`flow-edge ${getConnectionStatus('reply_generated')}`} d="M380 250 H280" markerEnd="url(#flow-arrow)" />
              <path className={`flow-edge ${getConnectionStatus('turn_persisted')}`} d="M150 300 V350" markerEnd="url(#flow-arrow)" />
              <path className={`flow-edge ${getConnectionStatus('response_sent')}`} d="M280 400 H380" markerEnd="url(#flow-arrow)" />
            </svg>

            {flowStages.map((stage) => {
              const status = getFlowStatus(stage);
              const duration = getFlowDuration(stage);
              const hasDuration = processingTrace.some(
                (step) => stage.traceIds.includes(step.id) && step.duration_ms !== null,
              );

              return (
                <article
                  aria-label={`${stage.title}: ${status}`}
                  className={`flow-node ${stage.position} ${status.replace(' ', '-')}`}
                  key={stage.id}
                >
                  <span className="node-port input-port" />
                  <span className="node-port output-port" />
                  <p className="node-category">{stage.category}</p>
                  <div className="node-heading">
                    <h3>{stage.title}</h3>
                    <span className={`node-status ${status.replace(' ', '-')}`}>
                      {status}
                    </span>
                  </div>
                  <p className="node-description">{stage.description}</p>
                  {hasDuration && (
                    <span className="node-duration">{duration.toFixed(1)} ms</span>
                  )}
                </article>
              );
            })}
          </div>
        </div>

        <footer className="flow-footer">
          <span className="privacy-indicator">
            <span aria-hidden="true" />
            Recent conversation turns + instructions go to Google Gemini
          </span>
          <span>Prompts and API keys stay hidden</span>
        </footer>
      </section>
    </main>
  );
}

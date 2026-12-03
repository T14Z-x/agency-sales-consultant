'use client';

import Link from 'next/link';
import { useState } from 'react';
import styles from './SystemOverview.module.css';

type StatusTone = 'implemented' | 'pending' | 'proposed';

interface ArchComponent {
  id: string;
  tier: 'Website & UI' | 'API & Auth' | 'Intelligence & Data' | 'Operations';
  name: string;
  status: StatusTone;
  statusLabel: string;
  summary: string;
  connectsTo: string[];
  dataFlow: string;
  files: string[];
}

interface JourneyStep {
  step: number;
  title: string;
  actor: string;
  detail: string;
  altPath: string;
  source: string;
}

interface ApiEndpointItem {
  method: 'GET' | 'POST';
  path: string;
  usedByFrontend: string;
  auth: string;
  notes: string;
}

interface ApiGroup {
  id: string;
  title: string;
  endpoints: ApiEndpointItem[];
}

interface StatusCardItem {
  id: string;
  name: string;
  status: StatusTone;
  statusLabel: string;
  detail: string;
}

const ARCH_COMPONENTS: ArchComponent[] = [
  {
    id: 'agency-website',
    tier: 'Website & UI',
    name: 'Customer / Agency Website',
    status: 'proposed',
    statusLabel: 'Not Implemented (External Repo)',
    summary:
      'Separate Next.js agency website maintained in an external repository (currently unavailable). Will mount the floating widget or embed frame.',
    connectsTo: ['Floating Chat Widget'],
    dataFlow:
      'Hosts the widget entry point; never connects directly to PostgreSQL or Gemini credentials.',
    files: ['docs/28-website-integration-specification.md'],
  },
  {
    id: 'floating-widget',
    tier: 'Website & UI',
    name: 'Floating Chat Widget',
    status: 'pending',
    statusLabel: 'Local UI Ready / Embed Pending',
    summary:
      'Bottom-right launcher and compact dialog panel reusing useVisitorChat, MessageList, ChatComposer, and ChatIcon. Running locally on /widget-preview; external embed loader pending.',
    connectsTo: ['Customer / Agency Website', 'Visitor Chat Frontend', 'REST API'],
    dataFlow:
      'Captures visitor text, image attachments, consent updates, and handoff details; renders formatted replies.',
    files: [
      'frontend/components/visitor-chat/FloatingChatWidget.tsx',
      'frontend/app/widget-preview/page.tsx',
    ],
  },
  {
    id: 'visitor-frontend',
    tier: 'Website & UI',
    name: 'Visitor Chat Frontend',
    status: 'implemented',
    statusLabel: 'Implemented',
    summary:
      'Full-page bilingual visitor chat (/) and shared visitor-chat hook/API/UI modules supporting idempotent retries, attachment reuse, and privacy controls.',
    connectsTo: ['Floating Chat Widget', 'REST API'],
    dataFlow:
      'Sends JSON/multipart requests with credentials: "include" and renders Markdown replies and handoff forms.',
    files: [
      'frontend/app/page.tsx',
      'frontend/lib/visitor-chat/useVisitorChat.ts',
      'frontend/lib/visitor-chat/api.ts',
    ],
  },
  {
    id: 'rest-api',
    tier: 'API & Auth',
    name: 'REST API',
    status: 'implemented',
    statusLabel: 'Implemented',
    summary:
      'FastAPI JSON and multipart routes under /api/* with CORSMiddleware, Pydantic schema validation, and PostgreSQL rate limiting.',
    connectsTo: ['Visitor Chat Frontend', 'Floating Chat Widget', 'FastAPI Backend', 'Visitor Auth & Sessions'],
    dataFlow:
      'Receives visitor conversation, message, attachment, handoff, consent, and privacy requests; returns validated schemas.',
    files: ['backend/app/main.py', 'backend/app/schemas.py'],
  },
  {
    id: 'visitor-auth',
    tier: 'API & Auth',
    name: 'Visitor Authentication & Sessions',
    status: 'implemented',
    statusLabel: 'Implemented (Same-Site Verified)',
    summary:
      'Issues opaque SHA-256 hashed tokens in HttpOnly SameSite=lax visitor_session cookies, enforces Origin/Referer allowlist, and rotates tokens on handoff.',
    connectsTo: ['REST API', 'FastAPI Backend', 'PostgreSQL Database'],
    dataFlow:
      'Validates visitor_session cookie and conversation ownership; returns 401 on invalid session and 404 on non-owned resources.',
    files: ['backend/app/visitor_auth.py', 'backend/app/config.py'],
  },
  {
    id: 'fastapi-backend',
    tier: 'API & Auth',
    name: 'FastAPI Backend',
    status: 'implemented',
    statusLabel: 'Implemented',
    summary:
      'Orchestrates message turns, idempotent client_message_id replay, AI consent enforcement, spending caps, local image storage, and live URL auditing.',
    connectsTo: ['REST API', 'Gemini AI', 'Sales Intelligence', 'PostgreSQL Database'],
    dataFlow:
      'Coordinates turn persistence, prompt resolution, AI budget reservations, and attachment validation (PNG/JPEG/WebP <= 5 MB).',
    files: [
      'backend/app/main.py',
      'backend/app/usage_controls.py',
      'backend/app/storage.py',
      'backend/app/url_audit.py',
    ],
  },
  {
    id: 'gemini-ai',
    tier: 'Intelligence & Data',
    name: 'Gemini AI',
    status: 'implemented',
    statusLabel: 'Implemented',
    summary:
      'Google Gemini adapter (gemini-3.1-flash-lite, store=False) generating schema-validated extraction updates, bilingual replies, and image visual summaries.',
    connectsTo: ['FastAPI Backend', 'Sales Intelligence'],
    dataFlow:
      'Receives conversation context, active prompt, and sales context; returns structured JSON replies and token usage metrics.',
    files: ['backend/app/llm_adapter.py', 'backend/app/prompts_manager.py'],
  },
  {
    id: 'sales-intelligence',
    tier: 'Intelligence & Data',
    name: 'Sales Intelligence',
    status: 'pending',
    statusLabel: 'Implemented / Draft Data Pending',
    summary:
      'Merges evidence-backed profile facts, computes fit/intent/readiness scores, matches approved service_catalog items, and detects handoff triggers. Seeded services remain in draft awaiting owner approval.',
    connectsTo: ['FastAPI Backend', 'Gemini AI', 'PostgreSQL Database'],
    dataFlow:
      'Reads approved services/knowledge docs; writes leads, lead_profile_facts, and handoff_requests.',
    files: ['backend/app/sales_intelligence.py'],
  },
  {
    id: 'postgres-db',
    tier: 'Intelligence & Data',
    name: 'PostgreSQL Database',
    status: 'implemented',
    statusLabel: 'Implemented',
    summary:
      'Primary store (migrations 001–016) for conversations, messages, attachments metadata, visitor sessions, leads, handoffs, consents, prompts, and AI usage logs.',
    connectsTo: ['FastAPI Backend', 'Visitor Authentication & Sessions', 'Sales Intelligence', 'Admin Dashboard'],
    dataFlow:
      'Persists all relational state, advisory locks, and audit logs.',
    files: ['backend/app/models.py', 'backend/migrations/'],
  },
  {
    id: 'admin-dashboard',
    tier: 'Operations',
    name: 'Admin Dashboard',
    status: 'implemented',
    statusLabel: 'Implemented (Some Route Tests Open)',
    summary:
      'Next.js operator/admin console (/admin/*) for conversations, leads, handoffs, service/knowledge approvals, prompts, privacy requests, usage caps, users, and audit logs.',
    connectsTo: ['PostgreSQL Database', 'Human Sales Team'],
    dataFlow:
      'Uses Argon2 cookie auth (/api/admin/*) with RBAC (admin/operator) and CSRF origin checks.',
    files: ['frontend/app/admin/', 'backend/app/admin_routes.py'],
  },
  {
    id: 'sales-team',
    tier: 'Operations',
    name: 'Human Sales Team',
    status: 'pending',
    statusLabel: 'Admin Queue Ready / Notifications Pending',
    summary:
      'Reviews qualified leads and handoff requests in /admin/leads and /admin/handoffs and approves services/knowledge. Automated email, Slack, CRM, and webhook alerts are not yet implemented.',
    connectsTo: ['Admin Dashboard'],
    dataFlow:
      'Consumes lead profiles, evidence quotes, and consented contact details from Admin UI.',
    files: ['frontend/app/admin/handoffs/page.tsx', 'frontend/app/admin/leads/page.tsx'],
  },
];

const JOURNEY_STEPS: JourneyStep[] = [
  {
    step: 1,
    title: 'Website visitor',
    actor: 'Visitor',
    detail: 'Arrives on the agency website or full-page chat route.',
    altPath: 'External agency website is currently simulated on /widget-preview.',
    source: 'frontend/app/widget-preview/page.tsx',
  },
  {
    step: 2,
    title: 'Opens floating widget',
    actor: 'FloatingChatWidget',
    detail: 'Clicks fixed bottom-right launcher (aria-expanded/aria-controls) or uses full-page chat.',
    altPath: 'Escape key closes attachment preview, privacy panel, or dialog.',
    source: 'frontend/components/visitor-chat/FloatingChatWidget.tsx',
  },
  {
    step: 3,
    title: 'Starts conversation',
    actor: 'useVisitorChat',
    detail: 'On first message (or manual Talk to Team), frontend calls POST /api/conversations.',
    altPath: 'If visitor_session cookie is missing, backend issues a new HttpOnly cookie; 401 retries once.',
    source: 'frontend/lib/visitor-chat/useVisitorChat.ts',
  },
  {
    step: 4,
    title: 'Visitor sends message',
    actor: 'ChatComposer',
    detail: 'Submits text (and optional PNG/JPEG/WebP image <= 5 MB) with a stable client_message_id.',
    altPath: 'Attachment upload runs first via POST .../attachments and is cached in pendingAttachment on failure.',
    source: 'frontend/components/visitor-chat/ChatComposer.tsx',
  },
  {
    step: 5,
    title: 'Frontend sends API request',
    actor: 'api.ts',
    detail: 'Calls POST /api/conversations/{id}/messages with credentials: "include".',
    altPath: '429 Retry-After shows localized cooldown notice; 403 ai_consent_withdrawn shows re-enable banner.',
    source: 'frontend/lib/visitor-chat/api.ts',
  },
  {
    step: 6,
    title: 'Backend validates session & request',
    actor: 'FastAPI + visitor_auth',
    detail: 'Checks Origin/Referer, visitor_session cookie, conversation ownership, rate limits, and idempotency.',
    altPath: 'Duplicate client_message_id with identical payload replays the stored assistant reply.',
    source: 'backend/app/main.py, backend/app/visitor_auth.py',
  },
  {
    step: 7,
    title: 'Gemini processes conversation',
    actor: 'llm_adapter',
    detail: 'Checks AI consent & budget reservation, optionally audits 1 public URL, and calls Gemini.',
    altPath: 'If AI is paused/capped/unavailable, backend preserves user message and returns HTTP 503.',
    source: 'backend/app/llm_adapter.py, backend/app/usage_controls.py',
  },
  {
    step: 8,
    title: 'Sales intelligence extracts info',
    actor: 'sales_intelligence',
    detail: 'Merges evidence-backed facts, updates fit/intent/readiness scores, and matches approved services.',
    altPath: 'Operator-confirmed facts are protected from overwrite; draft services are excluded.',
    source: 'backend/app/sales_intelligence.py',
  },
  {
    step: 9,
    title: 'Backend returns response',
    actor: 'FastAPI',
    detail: 'Commits user + assistant turns and returns MessageResponse with handoff_suggested flag.',
    altPath: 'IntegrityError on duplicate client_message_id returns 409.',
    source: 'backend/app/main.py',
  },
  {
    step: 10,
    title: 'Visitor receives response',
    actor: 'MessageList',
    detail: 'Renders assistant Markdown via FormattedMessage with copy-reply and attachment preview.',
    altPath: 'User can toggle language (Auto/EN/BN) or withdraw AI processing consent at any time.',
    source: 'frontend/components/visitor-chat/MessageList.tsx',
  },
  {
    step: 11,
    title: 'Lead qualification updates',
    actor: 'PostgreSQL',
    detail: 'Lead record, profile facts, and recommended service IDs are stored in PostgreSQL.',
    altPath: 'Automated outbound lead.qualified webhooks are proposed only (not yet implemented).',
    source: 'backend/app/models.py',
  },
  {
    step: 12,
    title: 'Handoff suggested or requested',
    actor: 'HandoffCard',
    detail: 'Opens automatically when handoff_suggested is true, or manually via Talk to Team.',
    altPath: 'Requires explicit follow_up_consent=true, email or phone, and matching policy_version; rotates session.',
    source: 'frontend/components/visitor-chat/HandoffCard.tsx',
  },
  {
    step: 13,
    title: 'Visible in admin dashboard',
    actor: 'Admin Console',
    detail: 'Conversations, lead scores, facts, and handoff queue appear in /admin/leads and /admin/handoffs.',
    altPath: 'Proposals/quotations workflow (ISS-05) is not yet implemented.',
    source: 'frontend/app/admin/',
  },
  {
    step: 14,
    title: 'Human sales team follows up',
    actor: 'Sales Team',
    detail: 'Operators inspect conversation history and contact details in Admin Dashboard to follow up.',
    altPath: 'Outbound email/Slack/CRM notifications are pending future webhook/notification work.',
    source: 'docs/28-website-integration-specification.md',
  },
];

const API_GROUPS: ApiGroup[] = [
  {
    id: 'conversations',
    title: 'Conversations & Messages (4 endpoints)',
    endpoints: [
      {
        method: 'POST',
        path: '/api/conversations',
        usedByFrontend: 'Yes (api.ts — retries once on 401)',
        auth: 'Origin check + get_or_create_visitor_session',
        notes: 'Creates conversation and issues visitor_session HttpOnly cookie if absent.',
      },
      {
        method: 'GET',
        path: '/api/conversations/{conversation_id}',
        usedByFrontend: 'Yes (api.ts — recent chat load)',
        auth: 'visitor_session cookie + ownership',
        notes: 'Returns Conversation with ordered messages and attachment summaries.',
      },
      {
        method: 'POST',
        path: '/api/conversations/{conversation_id}/messages',
        usedByFrontend: 'Yes (api.ts — idempotent client_message_id)',
        auth: 'Origin + visitor_session + ownership',
        notes: 'Runs AI consent check, rate limits, URL audit, Gemini, and sales intelligence.',
      },
      {
        method: 'POST',
        path: '/api/conversations/{conversation_id}/handoff',
        usedByFrontend: 'Yes (api.ts — HandoffCard submit)',
        auth: 'Origin + visitor_session + ownership',
        notes: 'Requires follow_up_consent=true and matching policy_version; rotates visitor_session.',
      },
    ],
  },
  {
    id: 'attachments',
    title: 'Image Attachments (2 endpoints)',
    endpoints: [
      {
        method: 'POST',
        path: '/api/conversations/{conversation_id}/attachments',
        usedByFrontend: 'Yes (api.ts — multipart/form-data)',
        auth: 'Origin + visitor_session + ownership',
        notes: 'Validates PNG/JPEG/WebP magic bytes and 5 MB limit; stores locally on disk.',
      },
      {
        method: 'GET',
        path: '/api/conversations/{conversation_id}/attachments/{attachment_id}',
        usedByFrontend: 'Yes (<img src> with cookie)',
        auth: 'visitor_session + ownership',
        notes: 'Serves raw bytes with X-Content-Type-Options: nosniff; cross-site <img> needs same-site/iframe.',
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy, Consent & Data Rights (4 endpoints)',
    endpoints: [
      {
        method: 'GET',
        path: '/api/privacy/policy',
        usedByFrontend: 'Yes (api.ts — mounted on load)',
        auth: 'Public',
        notes: 'Returns active settings.privacy_policy_version (default privacy_policy_v1).',
      },
      {
        method: 'POST',
        path: '/api/conversations/{conversation_id}/consent',
        usedByFrontend: 'Yes (api.ts — Pause/Enable AI)',
        auth: 'Origin + visitor_session + ownership',
        notes: 'Idempotently records granted/withdrawn for chat_ai_processing or contact_follow_up.',
      },
      {
        method: 'GET',
        path: '/api/conversations/{conversation_id}/export',
        usedByFrontend: 'Yes (api.ts — Export chat JSON)',
        auth: 'visitor_session + ownership',
        notes: 'Exports conversation, messages, attachment metadata, and consent records.',
      },
      {
        method: 'POST',
        path: '/api/conversations/{conversation_id}/privacy-request',
        usedByFrontend: 'Yes (delete only in api.ts)',
        auth: 'Origin + visitor_session + ownership',
        notes: 'Deletes immediately if no active lead/handoff exists; otherwise opens review request.',
      },
    ],
  },
  {
    id: 'sessions',
    title: 'Visitor Session Management (2 endpoints)',
    endpoints: [
      {
        method: 'POST',
        path: '/api/visitor/session/revoke',
        usedByFrontend: 'No (backend verified only)',
        auth: 'Origin + visitor_session',
        notes: 'Revokes current visitor session and clears cookie.',
      },
      {
        method: 'POST',
        path: '/api/visitor/session/rotate',
        usedByFrontend: 'No (auto-called inside /handoff)',
        auth: 'Origin + visitor_session',
        notes: 'Atomically revokes old session, issues new cookie, and transfers conversation ownership.',
      },
    ],
  },
];

const KNOWLEDGE_SOURCES: Array<{
  name: string;
  status: StatusTone;
  label: string;
  detail: string;
}> = [
  {
    name: 'Services (service_catalog)',
    status: 'pending',
    label: 'Engine Ready / Draft Seeds',
    detail: 'Deterministic matching implemented, but seeded services remain draft awaiting owner approval.',
  },
  {
    name: 'FAQs & Knowledge Docs',
    status: 'pending',
    label: 'Retrieval Ready / Content Needed',
    detail: 'retrieve_approved_knowledge filters strictly to approved + customer_facing rows.',
  },
  {
    name: 'Policies (Privacy & AI Notice)',
    status: 'implemented',
    label: 'Implemented',
    detail: 'Active policy_version served via /api/privacy/policy and enforced on consent/handoff.',
  },
  {
    name: 'Pricing & Quotations',
    status: 'proposed',
    label: 'Not Implemented (ISS-05)',
    detail: 'Commercial proposal/quote approval workflow (ADR-003) does not yet exist.',
  },
  {
    name: 'Agency Profile',
    status: 'pending',
    label: 'Prompt Baseline Only',
    detail: 'High-level agency framing lives in prompt presets; structured agency profile KB pending.',
  },
  {
    name: 'Portfolio & Case Studies',
    status: 'proposed',
    label: 'Not Supplied / Not Integrated',
    detail: 'Model is prohibited from inventing portfolio examples; approved case studies pending.',
  },
  {
    name: 'Sales Guidelines',
    status: 'implemented',
    label: 'Implemented (Prompt Manager)',
    detail: 'Core rules + editable human/classic prompt presets managed via /admin/prompts.',
  },
];

const SYSTEM_STATUS_ITEMS: StatusCardItem[] = [
  {
    id: 'frontend',
    name: 'Frontend',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: 'Next.js 14 visitor chat (/) and modular visitor-chat hook/API/UI components pass tsc and 37 unit tests.',
  },
  {
    id: 'floating-widget',
    name: 'Floating widget',
    status: 'pending',
    statusLabel: 'Pending (Local UI Ready)',
    detail: 'FloatingChatWidget.tsx and /widget-preview work locally; external embed loader/iframe wrapper pending.',
  },
  {
    id: 'backend',
    name: 'Backend',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: 'FastAPI app with rate limiting, AI spending controls, URL audit, local image storage, and privacy retention.',
  },
  {
    id: 'api',
    name: 'API',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: '12 visitor REST endpoints verified in backend/app/main.py with Pydantic schema validation.',
  },
  {
    id: 'gemini',
    name: 'Gemini integration',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: 'gemini-3.1-flash-lite adapter with schema validation, repeat repair, vision summary, and usage tracking.',
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: 'Migrations 001–016 cover conversations, sessions, leads, facts, handoffs, consents, prompts, and usage.',
  },
  {
    id: 'sales-intel',
    name: 'Sales intelligence',
    status: 'pending',
    statusLabel: 'Pending Approval / Eval',
    detail: 'Extraction, scoring, and matching implemented; seeded services are draft and EVAL-011 is missing.',
  },
  {
    id: 'admin',
    name: 'Admin dashboard',
    status: 'implemented',
    statusLabel: 'Implemented',
    detail: '11 /admin/* routes with Argon2 RBAC; /api/admin/leads* and /overview route tests remain open.',
  },
  {
    id: 'knowledge-base',
    name: 'Agency knowledge base',
    status: 'pending',
    statusLabel: 'Pending Content & ISS-05',
    detail: 'Approved-only retrieval exists; owner-approved services, FAQs, portfolio, and quote workflow pending.',
  },
  {
    id: 'website-integration',
    name: 'Website integration',
    status: 'proposed',
    statusLabel: 'Not Implemented',
    detail: 'External agency website repository is unavailable; embed format and cross-site cookie policy open.',
  },
  {
    id: 'webhooks',
    name: 'Webhooks',
    status: 'proposed',
    statusLabel: 'Proposed / Not Implemented',
    detail: 'No outbound webhook dispatcher exists yet; minimal event contract proposed in docs/28.',
  },
  {
    id: 'production-deploy',
    name: 'Production deployment',
    status: 'proposed',
    statusLabel: 'Not Implemented (M6 Blocked)',
    detail: 'Blocked on M4 production prerequisites (pricing, staging PG concurrency, terms) and M5 quality gate.',
  },
];

const MILESTONES: Array<{
  code: string;
  name: string;
  status: StatusTone;
  statusLabel: string;
  summary: string;
}> = [
  {
    code: 'M1',
    name: 'Foundation & Bilingual Multimodal Chat',
    status: 'implemented',
    statusLabel: 'Verified (Local Prototype)',
    summary: 'Core chat, PostgreSQL persistence, Gemini adapter, and bilingual UI verified locally.',
  },
  {
    code: 'M2',
    name: 'Multi-Division Sales Intelligence',
    status: 'pending',
    statusLabel: 'Partial',
    summary: 'Extraction, scoring, matching, and URL audit tested; services remain draft and EVAL-011 missing.',
  },
  {
    code: 'M3',
    name: 'Knowledge, Handoffs & Admin Operations',
    status: 'pending',
    statusLabel: 'Partial',
    summary: 'Admin auth, services/knowledge, handoffs, prompts (ISS-06), and users (ISS-07) built; ISS-05 not started.',
  },
  {
    code: 'M4',
    name: 'Security, Privacy & Pre-Launch Hardening',
    status: 'pending',
    statusLabel: 'Partial',
    summary: 'Visitor auth, rate limits, spending caps, and privacy controls tested locally; production gates open.',
  },
  {
    code: 'M5',
    name: 'Evaluation & Multilingual Quality Gate',
    status: 'proposed',
    statusLabel: 'Not Started',
    summary: 'Vitest unit tests (ISS-08 Partial) exist, but EVAL-001–015, fluent Bangla eval, and Playwright E2E are absent.',
  },
  {
    code: 'M6',
    name: 'Production Deployment & Embeddable Widget',
    status: 'proposed',
    statusLabel: 'Blocked (Prep In Progress)',
    summary: 'Blocked on M4 & M5. Website Integration Prep Phases 1–5.4 completed locally; Phase 6 & deploy pending.',
  },
];

function badgeClass(status: StatusTone) {
  if (status === 'implemented') return `${styles.badge} ${styles.badgeGreen}`;
  if (status === 'pending') return `${styles.badge} ${styles.badgeAmber}`;
  return `${styles.badge} ${styles.badgeGrey}`;
}

export default function SystemOverviewPage() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [selectedArchId, setSelectedArchId] = useState<string>('visitor-frontend');
  const [selectedStep, setSelectedStep] = useState<number>(1);
  const [openApiGroups, setOpenApiGroups] = useState<Record<string, boolean>>({
    conversations: true,
    attachments: false,
    privacy: false,
    sessions: false,
  });
  const [statusFilter, setStatusFilter] = useState<'all' | StatusTone>('all');

  const selectedArch =
    ARCH_COMPONENTS.find((item) => item.id === selectedArchId) ??
    ARCH_COMPONENTS[0];
  const activeStep =
    JOURNEY_STEPS.find((item) => item.step === selectedStep) ?? JOURNEY_STEPS[0];

  const counts = {
    implemented: SYSTEM_STATUS_ITEMS.filter((i) => i.status === 'implemented').length,
    pending: SYSTEM_STATUS_ITEMS.filter((i) => i.status === 'pending').length,
    proposed: SYSTEM_STATUS_ITEMS.filter((i) => i.status === 'proposed').length,
  };

  const filteredStatusItems =
    statusFilter === 'all'
      ? SYSTEM_STATUS_ITEMS
      : SYSTEM_STATUS_ITEMS.filter((item) => item.status === statusFilter);

  function toggleApiGroup(id: string) {
    setOpenApiGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return (
    <div className={styles.page} data-overview-theme={theme}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.headerTop}>
            <div>
              <p className={styles.eyebrow}>Architecture Explorer · Feature Branch</p>
              <h1 className={styles.title}>AI Sales Consultant — System Overview</h1>
              <p className={styles.subtitle}>
                Interactive, source-verified map of how the visitor chat, floating
                widget, FastAPI REST API, Gemini AI, sales intelligence, PostgreSQL,
                and admin operations connect.
              </p>
            </div>
            <div className={styles.headerControls}>
              <Link className={styles.navLink} href="/">
                Full-Page Chat
              </Link>
              <Link className={styles.navLink} href="/widget-preview">
                Widget Preview
              </Link>
              <Link className={styles.navLink} href="/admin">
                Admin Dashboard
              </Link>
              <button
                className={styles.themeBtn}
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                type="button"
              >
                {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
              </button>
            </div>
          </div>

          <div className={styles.summaryRow}>
            <div className={styles.legendRow} aria-label="Status legend">
              <span className={`${styles.badge} ${styles.badgeGreen}`}>
                <span className={styles.dot} />
                Implemented ({counts.implemented})
              </span>
              <span className={`${styles.badge} ${styles.badgeAmber}`}>
                <span className={styles.dot} />
                Pending / Incomplete ({counts.pending})
              </span>
              <span className={`${styles.badge} ${styles.badgeGrey}`}>
                <span className={styles.dot} />
                Proposed / Not Implemented ({counts.proposed})
              </span>
            </div>

            <nav aria-label="Overview sections" className={styles.sectionNav}>
              <a className={styles.sectionAnchor} href="#architecture">
                Architecture
              </a>
              <a className={styles.sectionAnchor} href="#journey">
                Journey
              </a>
              <a className={styles.sectionAnchor} href="#apis">
                REST APIs
              </a>
              <a className={styles.sectionAnchor} href="#knowledge">
                AI & Knowledge
              </a>
              <a className={styles.sectionAnchor} href="#qualification">
                Qualification
              </a>
              <a className={styles.sectionAnchor} href="#status">
                System Status
              </a>
              <a className={styles.sectionAnchor} href="#milestones">
                Milestones
              </a>
            </nav>
          </div>
        </header>

        {/* B. System Architecture Map */}
        <section className={styles.section} id="architecture">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>1. System Architecture Map</h2>
              <p className={styles.sectionDesc}>
                Click any component to inspect its responsibilities, connections,
                verified files, and current implementation status.
              </p>
            </div>
          </div>

          <div className={styles.archLayout}>
            <div className={styles.archDiagram}>
              {(
                [
                  'Website & UI',
                  'API & Auth',
                  'Intelligence & Data',
                  'Operations',
                ] as const
              ).map((tier, idx) => (
                <div key={tier}>
                  {idx > 0 && (
                    <div className={styles.tierConnector} aria-hidden="true">
                      <span>↓↑</span>
                    </div>
                  )}
                  <div className={styles.tierLabel}>{tier}</div>
                  <div className={styles.tierGrid}>
                    {ARCH_COMPONENTS.filter((c) => c.tier === tier).map((node) => (
                      <button
                        aria-pressed={selectedArch.id === node.id}
                        className={`${styles.nodeBtn}${
                          selectedArch.id === node.id ? ` ${styles.nodeBtnActive}` : ''
                        }`}
                        key={node.id}
                        onClick={() => setSelectedArchId(node.id)}
                        type="button"
                      >
                        <span className={styles.nodeCategory}>{node.tier}</span>
                        <span className={styles.nodeTitle}>{node.name}</span>
                        <span className={badgeClass(node.status)}>
                          <span className={styles.dot} />
                          {node.statusLabel}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <aside aria-label="Component details" className={styles.detailPanel}>
              <span className={badgeClass(selectedArch.status)}>
                <span className={styles.dot} />
                {selectedArch.statusLabel}
              </span>
              <h3 className={styles.detailTitle}>{selectedArch.name}</h3>
              <div className={styles.detailBlock}>
                <strong>What it does</strong>
                <p>{selectedArch.summary}</p>
              </div>
              <div className={styles.detailBlock}>
                <strong>Connects to</strong>
                <p>{selectedArch.connectsTo.join(' · ')}</p>
              </div>
              <div className={styles.detailBlock}>
                <strong>Information sent / received</strong>
                <p>{selectedArch.dataFlow}</p>
              </div>
              <div className={styles.detailBlock}>
                <strong>Verified repository paths</strong>
                <ul className={styles.codeList}>
                  {selectedArch.files.map((file) => (
                    <li key={file}>{file}</li>
                  ))}
                </ul>
              </div>
            </aside>
          </div>
        </section>

        {/* C. Customer Journey Flow */}
        <section className={styles.section} id="journey">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>2. End-to-End Customer Journey</h2>
              <p className={styles.sectionDesc}>
                Select any step to inspect decision points, error/consent paths, and
                source modules.
              </p>
            </div>
          </div>

          <div className={styles.journeyGrid}>
            {JOURNEY_STEPS.map((item) => (
              <button
                aria-pressed={activeStep.step === item.step}
                className={`${styles.stepBtn}${
                  activeStep.step === item.step ? ` ${styles.stepBtnActive}` : ''
                }`}
                key={item.step}
                onClick={() => setSelectedStep(item.step)}
                type="button"
              >
                <span className={styles.stepNum}>
                  Step {item.step} · {item.actor}
                </span>
                <span className={styles.stepLabel}>{item.title}</span>
              </button>
            ))}
          </div>

          <div className={styles.journeyDetail} role="region" aria-label="Journey step details">
            <h3>
              Step {activeStep.step}: {activeStep.title}
            </h3>
            <p>
              <strong>Primary flow:</strong> {activeStep.detail}
            </p>
            <p>
              <strong>Decision / alternate path:</strong> {activeStep.altPath}
            </p>
            <p>
              <strong>Source:</strong> <code>{activeStep.source}</code>
            </p>
          </div>
        </section>

        {/* D. API and Integration Map */}
        <section className={styles.section} id="apis">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>3. Verified Visitor REST APIs</h2>
              <p className={styles.sectionDesc}>
                All 12 visitor endpoints verified in <code>backend/app/main.py</code>.
                Outbound webhooks are proposed only and excluded from implemented APIs.
              </p>
            </div>
          </div>

          <div className={styles.apiGroups}>
            {API_GROUPS.map((group) => {
              const isOpen = Boolean(openApiGroups[group.id]);
              return (
                <div className={styles.apiGroup} key={group.id}>
                  <button
                    aria-expanded={isOpen}
                    className={styles.apiGroupTrigger}
                    onClick={() => toggleApiGroup(group.id)}
                    type="button"
                  >
                    <span>{group.title}</span>
                    <span>{isOpen ? 'Hide' : 'Show'}</span>
                  </button>
                  {isOpen && (
                    <table className={styles.apiTable}>
                      <thead>
                        <tr>
                          <th>Endpoint</th>
                          <th>Frontend Usage</th>
                          <th>Auth & Origin</th>
                          <th>Behavior</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.endpoints.map((ep) => (
                          <tr key={`${ep.method}-${ep.path}`}>
                            <td>
                              <span className={styles.methodBadge}>{ep.method}</span>
                              <code className={styles.pathCode}>{ep.path}</code>
                            </td>
                            <td>{ep.usedByFrontend}</td>
                            <td>{ep.auth}</td>
                            <td>{ep.notes}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* E. AI Processing & Knowledge Flow */}
        <section className={styles.section} id="knowledge">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>4. AI Processing & Knowledge Flow</h2>
              <p className={styles.sectionDesc}>
                Distinguishes verified runtime retrieval (approved-only DB rows) from
                pending or unsupplied agency knowledge sources.
              </p>
            </div>
          </div>

          <div className={styles.pipelineRow}>
            {[
              ['Visitor Message', 'Text + optional PNG/JPEG/WebP image'],
              ['Backend Guardrails', 'Rate limits, AI consent check, URL audit, budget lock'],
              ['Gemini AI', 'gemini-3.1-flash-lite structured JSON + vision summary'],
              ['Sales Intelligence', 'Fact merge, scores, approved services & KB retrieval'],
              ['Validated Response', 'Markdown reply + handoff_suggested flag'],
            ].map(([title, desc]) => (
              <div className={styles.pipelineCard} key={title}>
                <strong>{title}</strong>
                <span>{desc}</span>
              </div>
            ))}
          </div>

          <div className={styles.knowledgeGrid}>
            {KNOWLEDGE_SOURCES.map((source) => (
              <div className={styles.knowledgeCard} key={source.name}>
                <div className={styles.knowledgeCardHead}>
                  <strong>{source.name}</strong>
                  <span className={badgeClass(source.status)}>
                    {source.label}
                  </span>
                </div>
                <p>{source.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* F. Lead Qualification & Handoff */}
        <section className={styles.section} id="qualification">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>5. Lead Qualification & Human Handoff</h2>
              <p className={styles.sectionDesc}>
                Verified lifecycle across <code>sales_intelligence.py</code>,{' '}
                <code>main.py</code>, and <code>/admin/handoffs</code>.
              </p>
            </div>
          </div>

          <div className={styles.pipelineRow}>
            {[
              ['1. Info Collection', 'Conversational discovery + optional URL/image context'],
              ['2. Profile Facts', 'Evidence-quoted facts; operator-confirmed facts protected'],
              ['3. Intent & Readiness', 'Separate fit, intent, and readiness scores recomputed per turn'],
              ['4. Service Matching', 'Deterministic match against approved service_catalog only'],
              ['5. Handoff Trigger', 'detect_handoff_reason sets handoff_suggested=true'],
              ['6. Contact & Consent', 'HandoffCard requires explicit follow_up_consent + policy_version'],
              ['7. Admin Visibility', 'Persisted in PostgreSQL; visible in /admin/leads & /admin/handoffs'],
              ['8. Human Follow-up', 'Sales team reviews queue manually (webhooks proposed, not built)'],
            ].map(([title, desc]) => (
              <div className={styles.pipelineCard} key={title}>
                <strong>{title}</strong>
                <span>{desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* G. System Status Dashboard */}
        <section className={styles.section} id="status">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>6. System Status Dashboard</h2>
              <p className={styles.sectionDesc}>
                Filter components by verified implementation status.
              </p>
            </div>
            <div className={styles.filterBar} role="group" aria-label="Filter system status">
              {(
                [
                  ['all', 'All'],
                  ['implemented', 'Implemented'],
                  ['pending', 'Pending'],
                  ['proposed', 'Proposed'],
                ] as const
              ).map(([value, label]) => (
                <button
                  aria-pressed={statusFilter === value}
                  className={`${styles.filterBtn}${
                    statusFilter === value ? ` ${styles.filterBtnActive}` : ''
                  }`}
                  key={value}
                  onClick={() => setStatusFilter(value)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.statusGrid}>
            {filteredStatusItems.map((item) => (
              <div className={styles.statusCard} key={item.id}>
                <div className={styles.knowledgeCardHead}>
                  <strong>{item.name}</strong>
                  <span className={badgeClass(item.status)}>
                    <span className={styles.dot} />
                    {item.statusLabel}
                  </span>
                </div>
                <p>{item.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* H. Project Progress Section */}
        <section className={styles.section} id="milestones">
          <div className={styles.sectionHead}>
            <div>
              <h2 className={styles.sectionTitle}>7. Project Milestones & Readiness</h2>
              <p className={styles.sectionDesc}>
                Synced with <code>docs/26-master-milestone-tracker.md</code>.
                Production deployment (M6) remains blocked on M4 and M5 gates.
              </p>
            </div>
          </div>

          <div className={styles.milestoneGrid}>
            {MILESTONES.map((ms) => (
              <div className={styles.statusCard} key={ms.code}>
                <div className={styles.knowledgeCardHead}>
                  <strong>
                    {ms.code} — {ms.name}
                  </strong>
                  <span className={badgeClass(ms.status)}>
                    <span className={styles.dot} />
                    {ms.statusLabel}
                  </span>
                </div>
                <p>{ms.summary}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

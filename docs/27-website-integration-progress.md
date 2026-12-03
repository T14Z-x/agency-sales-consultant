# 27 — Website Integration Preparation Progress

**Date:** 2026-11-23<br>
**Branch:** `feature/website-assistant-integration`<br>
**HEAD Commit:** `9a208c9` *(Phases 4.1–5.2 committed; Phases 5.3–5.4 documentation uncommitted in working tree)*<br>
**Status:** **In Progress** *(widget UI, preview route, backend audit, and integration spec complete in this repo; embed loader, webhooks, and external website integration remain pending)*

---

## 1. Purpose and Scope

This document records the incremental preparation of the AI Sales Consultant frontend so that the visitor chat experience can be reused across:

1. The existing full-page chat (`frontend/app/page.tsx`).
2. A future floating assistant widget.
3. Future independent clients connecting through documented HTTP APIs.

The current scope is strictly limited to refactoring and testing reusable visitor chat building blocks inside this repository while preserving all existing full-page chat behavior, backend API contracts, authentication, and styling.

---

## 2. Target Integration Architecture & Repository Separation

- **Repository Separation:**
  - **AI Sales Consultant repository (this repo):** Owns the FastAPI backend, PostgreSQL persistence, Gemini adapter, admin operations UI, and reusable visitor chat modules.
  - **Agency website repository (separate repo):** Maintained independently by another developer and currently unavailable. Website-side mounting and styling integration are deferred until access is available.
- **Agreed Hybrid Integration Model:**
  - **REST API (synchronous):** Real-time visitor conversation lifecycle (conversation creation, message submission, attachment upload, consent updates, human handoff, data export, and privacy requests).
  - **Webhooks (asynchronous, planned):** Outbound notifications for asynchronous events such as qualified leads and human handoffs. *(Not yet implemented.)*

---

## 3. Completed Phases (1 – 5.4)

| Phase | Scope | Status | Summary |
|---|---|---|---|
| **Phase 1** | Shared types & bilingual copy | **Completed** | Extracted visitor chat TypeScript types into `frontend/lib/visitor-chat/types.ts` and English/Bangla copy + `getInterfaceLanguage` helper into `frontend/lib/visitor-chat/copy.ts`. |
| **Phase 2** | Visitor HTTP API module | **Completed** | Extracted all 9 visitor `fetch` calls into `frontend/lib/visitor-chat/api.ts` with `VisitorApiError`, configurable `apiBaseUrl`, `credentials: 'include'`, `401` conversation-creation retry, `429 Retry-After` metadata, and `403 ai_consent_withdrawn` error code propagation. |
| **Phase 3** | Reusable `useVisitorChat` hook | **Completed** | Extracted conversation state, message sending, `client_message_id` idempotency, `pendingAttachment` retry reuse, image validation, consent state, privacy policy loading, and handoff state/actions into `frontend/lib/visitor-chat/useVisitorChat.ts`; refactored `frontend/app/page.tsx` to consume it. |
| **Phase 3.1** | Focused hook unit tests | **Completed** | Added `frontend/tests/unit/use-visitor-chat.test.ts` covering initial state, policy fetch, first-message conversation creation, `client_message_id` retry preservation, attachment reuse on retry, HTTP `429` handling, `403 ai_consent_withdrawn`, conversation loading/`401` handling, consent updates, and handoff submission. |
| **Phase 4.0** | UI extraction inspection (read-only) | **Completed** | Inspected `frontend/app/page.tsx` and `frontend/app/globals.css`, mapped reusable UI candidates, props/callbacks, CSS risks, and defined a safe extraction order starting with `FormattedMessage`. |
| **Phase 4.1** | `FormattedMessage` extraction | **Completed** | Extracted `FormattedMessage` and `renderInlineMarkdown` into `frontend/components/visitor-chat/FormattedMessage.tsx`, preserving `.message-markdown` rendering, and added `frontend/tests/unit/formatted-message.test.tsx`. |
| **Phase 4.2** | `ChatIcon` extraction | **Completed** | Extracted all 19 `IconName` SVG definitions into `frontend/components/visitor-chat/ChatIcon.tsx`, migrated all `<Icon />` usages in `frontend/app/page.tsx`, and added `frontend/tests/unit/chat-icon.test.tsx`. |
| **Phase 4.3** | `HandoffCard` extraction | **Completed** | Extracted controlled handoff form and success banner into `frontend/components/visitor-chat/HandoffCard.tsx` (`HandoffCardProps`) keeping validation/submission in `useVisitorChat`, and added `frontend/tests/unit/handoff-card.test.tsx`. |
| **Phase 4.4** | `MessageList` extraction | **Completed** | Extracted the `.thread` message list, attachment thumbnail/scanning state, copy button, working status indicator, `HandoffCard`, and `aiConsentWithdrawn` banner into `frontend/components/visitor-chat/MessageList.tsx` (`MessageListProps`), and added `frontend/tests/unit/message-list.test.tsx`. |
| **Phase 4.5** | `ChatComposer` extraction | **Completed** | Extracted `<footer className="composer-wrap">`, error/info banners, attachment preview chip (`formatFileSize`), file input, controlled textarea, send button, and bilingual privacy link into `frontend/components/visitor-chat/ChatComposer.tsx` (`ChatComposerProps`), and added `frontend/tests/unit/chat-composer.test.tsx`. |
| **Phase 5.0** | Floating widget architecture inspection | **Completed** | Audited component reuse, CSS isolation, desktop/mobile responsiveness, and cross-origin cookie constraints. |
| **Phase 5.1** | Floating chat widget | **Completed** | Created `FloatingChatWidget.tsx`, `FloatingChatWidget.module.css`, and `floating-chat-widget.test.tsx` reusing `useVisitorChat`, `MessageList`, `ChatComposer`, and `ChatIcon` with accessible launcher, Escape-to-close, mobile sheet, handoff, and privacy/export/delete controls. |
| **Phase 5.2** | Local widget preview route | **Completed** | Created `frontend/app/widget-preview/page.tsx` mounting `FloatingChatWidget` over a neutral placeholder agency page (`HTTP 200` on `/widget-preview`). |
| **Phase 5.3** | Backend integration audit (read-only) | **Completed** | Verified all visitor endpoints, `visitor_session` cookie/CORS/origin behavior, handoff/lead lifecycle, attachment flow, and confirmed absence of outbound webhooks. |
| **Phase 5.4** | Website integration specification | **Completed** | Created `docs/28-website-integration-specification.md` documenting verified REST contracts, security/CORS, lifecycle, attachments, proposed webhooks, embed tradeoffs, deployment checklist, and open owner decisions. |

The existing full-page visitor chat (`frontend/app/page.tsx`) now uses all five extracted components (`ChatIcon`, `MessageList`, and `ChatComposer` directly, with `FormattedMessage` and `HandoffCard` rendered through `MessageList`). Page-level responsibilities — including the sidebar, recent-chats `localStorage` list, theme toggle, welcome screen/starter cards, privacy notice modal, image lightbox, and drag-and-drop overlay — remain in `frontend/app/page.tsx`.

---

## 4. Files Created or Modified

- **Committed in `cd91802` (Phases 1–3.1 + initial docs):**
  - `frontend/app/page.tsx`
  - `frontend/lib/visitor-chat/types.ts`
  - `frontend/lib/visitor-chat/copy.ts`
  - `frontend/lib/visitor-chat/api.ts`
  - `frontend/lib/visitor-chat/useVisitorChat.ts`
  - `frontend/tests/unit/use-visitor-chat.test.ts`
  - `docs/26-master-milestone-tracker.md`
  - `docs/27-website-integration-progress.md`
- **Uncommitted in working tree (Phases 4.1–5.4 + doc updates):**
  - Modified: `frontend/app/page.tsx`, `docs/26-master-milestone-tracker.md`, `docs/27-website-integration-progress.md`
  - Created components & preview route:
    - `frontend/components/visitor-chat/FormattedMessage.tsx`
    - `frontend/components/visitor-chat/ChatIcon.tsx`
    - `frontend/components/visitor-chat/HandoffCard.tsx`
    - `frontend/components/visitor-chat/MessageList.tsx`
    - `frontend/components/visitor-chat/ChatComposer.tsx`
    - `frontend/components/visitor-chat/FloatingChatWidget.tsx`
    - `frontend/components/visitor-chat/FloatingChatWidget.module.css`
    - `frontend/app/widget-preview/page.tsx`
  - Created unit tests:
    - `frontend/tests/unit/formatted-message.test.tsx`
    - `frontend/tests/unit/chat-icon.test.tsx`
    - `frontend/tests/unit/handoff-card.test.tsx`
    - `frontend/tests/unit/message-list.test.tsx`
    - `frontend/tests/unit/chat-composer.test.tsx`
    - `frontend/tests/unit/floating-chat-widget.test.tsx`
  - Created documentation:
    - `docs/28-website-integration-specification.md`

---

## 5. Verification Evidence So Far

- **Latest Targeted Unit Tests (Phase 5.1 combined run):**
  - Command: `npm --prefix frontend run test:unit -- tests/unit/floating-chat-widget.test.tsx tests/unit/chat-composer.test.tsx tests/unit/message-list.test.tsx tests/unit/handoff-card.test.tsx tests/unit/chat-icon.test.tsx tests/unit/formatted-message.test.tsx tests/unit/use-visitor-chat.test.ts --poolOptions.forks.singleFork --testTimeout=10000`
  - Result: **7 test files passed, 37 tests passed, 0 failed** (duration: `2.10s`: `floating-chat-widget.test.tsx` 4, `chat-composer.test.tsx` 5, `message-list.test.tsx` 6, `handoff-card.test.tsx` 6, `chat-icon.test.tsx` 2, `formatted-message.test.tsx` 6, `use-visitor-chat.test.ts` 8).
- **Local Preview Route Check (Phase 5.2):**
  - `curl -s -o /dev/null -w "PREVIEW_HTTP_%{http_code}\n" http://localhost:3000/widget-preview` → **`PREVIEW_HTTP_200`**.
- **TypeScript Typecheck:**
  - Command: `cd frontend && ./node_modules/.bin/tsc --noEmit`
  - Result: **Passed** (exit code `0`).
- **Git Diff Hygiene:**
  - Command: `git diff --check`
  - Result: **Passed** (exit code `0`).

---

## 6. Remaining Testing Gaps

- `exportConversationData`, `deleteConversationData`, `openHandoffConversation`, `startNewChat`, `acceptImageFile` MIME/size rejection errors, and the `2.6s` `statusTick` interval in `useVisitorChat.ts` do not yet have unit tests.
- Direct `fetch`-level unit tests for `frontend/lib/visitor-chat/api.ts` (including `401` retry on `createVisitorConversation`) have not been written.
- Full-page integration/rendering tests for `frontend/app/page.tsx` and Playwright E2E tests remain open (tracked under `ISS-08` in M5).

---

## 7. Planned Next Phases (Still Pending)

> **Note:** Completing Phase 4 UI extraction and Phase 5.1–5.4 widget/spec preparation does **not** mean external website integration or production deployment is complete. The following items remain pending:

1. **Widget launcher & external embed loader:** Build or configure the external embeddable loader / `/embed` iframe route and host-isolated styling (pending owner embed choice).
2. **Outbound webhooks (if approved):** Implement durable `webhook_deliveries` and signed dispatch for `handoff.requested` / `lead.qualified`.
3. **Phase 6 — Integration with the separate agency website:** Integrate with the external agency website repository when access becomes available.
4. **Deployment and production validation:** Complete deployment topology, TLS, backups, and production validation (including M4/M5 prerequisites).
5. **Hosting-specific configuration and security validation:** Validate authentication, `CORS` / `SameSite` cookie behavior across origins, and hosting-specific security controls.

---

## 8. Known Constraints & Open Risks

- **External repository unavailable:** The separate agency website repository cannot be inspected or modified yet.
- **Cross-origin session behavior unverified:** Visitor authentication currently relies on an `HttpOnly`, `SameSite=lax` `visitor_session` cookie and an origin allowlist; cross-origin / subdomain deployment behavior with an external website host has not been tested.
- **Milestone blockers remain:** **M6** remains **Blocked** on **M4** production prerequisites (spending protection enabled, verified Gemini token pricing, PostgreSQL staging concurrency validation, provider terms, retention policy) and the **M5** quality gate (`EVAL-001`–`EVAL-015`, fluent Bangla/Banglish evaluation, frontend E2E tests).

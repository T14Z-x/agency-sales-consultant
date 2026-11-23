# 27 — Website Integration Preparation Progress

**Date:** 2026-11-23<br>
**Branch:** `feature/website-assistant-integration`<br>
**HEAD Commit:** `cd91802` *(Phases 1–3.1 checkpoint; Phases 4.0–4.5 uncommitted in working tree)*<br>
**Status:** **In Progress** *(preparation inside AI Sales Consultant repository only; floating widget, embed loader, and external website integration have not started)*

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

## 3. Completed Phases (1 – 4.5)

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
- **Uncommitted in working tree (Phases 4.1–4.5 + doc updates):**
  - Modified: `frontend/app/page.tsx`, `docs/26-master-milestone-tracker.md`, `docs/27-website-integration-progress.md`
  - Created components:
    - `frontend/components/visitor-chat/FormattedMessage.tsx`
    - `frontend/components/visitor-chat/ChatIcon.tsx`
    - `frontend/components/visitor-chat/HandoffCard.tsx`
    - `frontend/components/visitor-chat/MessageList.tsx`
    - `frontend/components/visitor-chat/ChatComposer.tsx`
  - Created component tests:
    - `frontend/tests/unit/formatted-message.test.tsx`
    - `frontend/tests/unit/chat-icon.test.tsx`
    - `frontend/tests/unit/handoff-card.test.tsx`
    - `frontend/tests/unit/message-list.test.tsx`
    - `frontend/tests/unit/chat-composer.test.tsx`

---

## 5. Verification Evidence So Far

- **Latest Targeted Unit Tests (Phase 4.5 combined run):**
  - Command: `npm --prefix frontend run test:unit -- tests/unit/chat-composer.test.tsx tests/unit/message-list.test.tsx tests/unit/handoff-card.test.tsx tests/unit/chat-icon.test.tsx tests/unit/formatted-message.test.tsx tests/unit/use-visitor-chat.test.ts --poolOptions.forks.singleFork --testTimeout=10000`
  - Result: **6 test files passed, 33 tests passed, 0 failed** (duration: `1.74s`: `chat-composer.test.tsx` 5, `message-list.test.tsx` 6, `handoff-card.test.tsx` 6, `chat-icon.test.tsx` 2, `formatted-message.test.tsx` 6, `use-visitor-chat.test.ts` 8).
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

> **Note:** Completing Phase 4 UI component extraction does **not** mean the floating website widget is complete. The following items remain pending:

1. **Phase 5 — Floating chat widget:** Build the floating website chat widget on top of `useVisitorChat` and the extracted `frontend/components/visitor-chat/` components.
2. **Widget launcher and embed loader:** Build or configure the launcher, embeddable loader, and scoped styling for external host pages.
3. **API and webhook contracts:** Define and document the website integration REST API and outbound webhook contracts.
4. **Phase 6 — Integration with the separate agency website:** Integrate with the external agency website repository when access becomes available.
5. **Deployment and production validation:** Complete deployment topology, TLS, backups, and production validation (including M4/M5 prerequisites).
6. **Hosting-specific configuration and security validation:** Validate authentication, `CORS` / `SameSite` cookie behavior across origins, and hosting-specific security controls.

---

## 8. Known Constraints & Open Risks

- **External repository unavailable:** The separate agency website repository cannot be inspected or modified yet.
- **Cross-origin session behavior unverified:** Visitor authentication currently relies on an `HttpOnly`, `SameSite=lax` `visitor_session` cookie and an origin allowlist; cross-origin / subdomain deployment behavior with an external website host has not been tested.
- **Milestone blockers remain:** **M6** remains **Blocked** on **M4** production prerequisites (spending protection enabled, verified Gemini token pricing, PostgreSQL staging concurrency validation, provider terms, retention policy) and the **M5** quality gate (`EVAL-001`–`EVAL-015`, fluent Bangla/Banglish evaluation, frontend E2E tests).

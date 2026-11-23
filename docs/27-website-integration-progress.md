# 27 — Website Integration Preparation Progress

**Date:** 2026-11-23<br>
**Branch:** `feature/website-assistant-integration`<br>
**HEAD Commit:** `5016f07`<br>
**Status:** **In Progress** *(preparation inside AI Sales Consultant repository only; external website integration has not started)*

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

## 3. Completed Phases (1 – 3.1)

| Phase | Scope | Status | Summary |
|---|---|---|---|
| **Phase 1** | Shared types & bilingual copy | **Completed** | Extracted visitor chat TypeScript types into `frontend/lib/visitor-chat/types.ts` and English/Bangla copy + `getInterfaceLanguage` helper into `frontend/lib/visitor-chat/copy.ts`. |
| **Phase 2** | Visitor HTTP API module | **Completed** | Extracted all 9 visitor `fetch` calls into `frontend/lib/visitor-chat/api.ts` with `VisitorApiError`, configurable `apiBaseUrl`, `credentials: 'include'`, `401` conversation-creation retry, `429 Retry-After` metadata, and `403 ai_consent_withdrawn` error code propagation. |
| **Phase 3** | Reusable `useVisitorChat` hook | **Completed** | Extracted conversation state, message sending, `client_message_id` idempotency, `pendingAttachment` retry reuse, image validation, consent state, privacy policy loading, and handoff state/actions into `frontend/lib/visitor-chat/useVisitorChat.ts`; refactored `frontend/app/page.tsx` to consume it while retaining page-specific layout, sidebar, theme, recent-chats `localStorage`, lightbox, and download UI. |
| **Phase 3.1** | Focused hook unit tests | **Completed** | Added `frontend/tests/unit/use-visitor-chat.test.ts` covering initial state, policy fetch, first-message conversation creation, `client_message_id` retry preservation, attachment reuse on retry, HTTP `429` handling, `403 ai_consent_withdrawn`, conversation loading/`401` handling, consent updates, and handoff submission. |

---

## 4. Files Created or Modified

*(Currently uncommitted in the working tree on `feature/website-assistant-integration`)*

- **Modified:**
  - `frontend/app/page.tsx`
  - `docs/26-master-milestone-tracker.md`
- **Created:**
  - `frontend/lib/visitor-chat/types.ts`
  - `frontend/lib/visitor-chat/copy.ts`
  - `frontend/lib/visitor-chat/api.ts`
  - `frontend/lib/visitor-chat/useVisitorChat.ts`
  - `frontend/tests/unit/use-visitor-chat.test.ts`
  - `docs/27-website-integration-progress.md`

---

## 5. Verification Evidence So Far

- **Targeted Hook Unit Tests:**
  - Command: `npm --prefix frontend run test:unit -- tests/unit/use-visitor-chat.test.ts --poolOptions.forks.singleFork --testTimeout=10000`
  - Result: **1 test file passed, 8 tests passed, 0 failed** (duration: `1.28s`, mocked `api.ts` functions).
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
- Component-level and E2E rendering tests for `frontend/app/page.tsx` remain open (tracked under `ISS-08` in M5).

---

## 7. Planned Next Phases

1. Extract reusable visitor chat UI components from `frontend/app/page.tsx`.
2. Build the floating website chat widget on top of `useVisitorChat` and the reusable UI components.
3. Define and document the website integration API and webhook contracts.
4. Integrate with the separate agency website repository when access becomes available.
5. Validate authentication, hosting, cross-origin (`CORS` / `SameSite` cookie) behavior, and deployment.

---

## 8. Known Constraints & Open Risks

- **External repository unavailable:** The separate agency website repository cannot be inspected or modified yet.
- **Cross-origin session behavior unverified:** Visitor authentication currently relies on an `HttpOnly`, `SameSite=lax` `visitor_session` cookie and an origin allowlist; cross-origin / subdomain deployment behavior with an external website host has not been tested.
- **Milestone blockers remain:** **M6** remains **Blocked** on **M4** production prerequisites (spending protection enabled, verified Gemini token pricing, PostgreSQL staging concurrency validation, provider terms, retention policy) and the **M5** quality gate (`EVAL-001`–`EVAL-015`, fluent Bangla/Banglish evaluation, frontend E2E tests).

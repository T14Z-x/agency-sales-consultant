# AI Sales Consultant --- Project Handoff (Historical Snapshot: 23 November 2026)

> **Historical Snapshot Notice:** This document is a **dated historical handoff snapshot from 23 November 2026** (captured at commit `17b2e45`). It is preserved for project history and does **not** reflect current Phase 3 status, dependency versions, or latest test counts. For current repository status, refer to `docs/PROJECT-REPORT.md`, `docs/AI-Agent-Consultant-Report.md`, `docs/26-master-milestone-tracker.md`, and `git log`.

**Snapshot date:** 23 November 2026\
**Historical purpose:** Preserved the project context, verified Git state at `17b2e45`, completed work, unresolved items, and next steps as of 23 November 2026.

------------------------------------------------------------------------

## 1. Project overview

We are building an **AI Sales Consultant / Sales Operating System** for
an agency. It is more than an FAQ chatbot: it should discover prospect
needs, qualify leads, recommend relevant services, retain structured
customer context, draft project briefs/proposals, handle objections
within approved rules, and hand off to humans.

AI may conduct discovery, make recommendations, and prepare drafts. A
human must approve final prices, discounts, final scope, contracts,
legal commitments, and other commercial promises.

### Agency divisions

1. Brand & Creative
2. Digital Growth
3. Technology & Digital Products
4. AI & Automation

**The agency brand name is undecided. Do not invent or use a company name.**

### Product direction

- Initial channel: website chat.
- Later channels: WhatsApp and email.
- Agency-first ownership; SaaS may be considered later.
- Hosted AI models first; local models may be considered for selected tasks later.
- Business knowledge preparation is intentionally deferred. Do not invent service details, pricing, case studies, portfolio claims, or final proposals.

## 2. Technical direction

Intended architecture:
- Frontend: Next.js, React, TypeScript.
- Backend: Python, FastAPI.
- Database: PostgreSQL (SQLite used in local/offline unit tests).
- Local development: Ubuntu Linux and VS Code.
- Containers: Docker.
- AI provider: currently Gemini.

Keep changes incremental. Avoid unnecessary dependencies, microservices,
Redis, Celery, or a vector database unless a concrete requirement
justifies them. Older documentation mentions future options such as
LangGraph, Ollama, and pgvector; these are not all implemented.
Distinguish documented plans from actual code.

## 3. Milestones & key documentation

The project tracker defines:
1. M1 --- Foundation & Bilingual Multimodal Chat
2. M2 --- Multi-Division Sales Intelligence
3. M3 --- Knowledge, Handoffs & Admin Operations
4. M4 --- Security, Privacy & Pre-Launch Hardening
5. M5 --- Evaluation & Multilingual Quality *(currently `Not Started`)*
6. M6 --- Production Deployment & Embeddable Widget *(currently `Blocked`)*

Key project documentation:
- `docs/22-project-audit-report.md`
- `docs/26-master-milestone-tracker.md`
- `docs/27-website-integration-progress.md`
- `docs/28-website-integration-specification.md`
- `docs/29-ai-evaluation-readiness-audit.md`
- `docs/17-full-functionality-checklist.md`
- `docs/19-admin-dashboard-plan.md`
- `docs/Services_and_Capabilities_v1.md`

Use current repository versions as the source of truth. This handoff is
a snapshot, not a replacement for the tracker.

## 4. Exact Current Git State (Inspected 23 November 2026)

- **Repository root:** local repository checkout (`<repo-root>`)
- **Current branch:** `feature/website-assistant-integration`
- **Current HEAD commit:** `17b2e45` (`test: add sales evaluation regression suite`)
- **Upstream tracking:** `origin/feature/website-assistant-integration` (synchronized: 0 ahead, 0 behind locally)
- **Working tree before this handoff edit:** Clean (`git status --short -u` empty)

### Local feature branches and Git relationship

- **`feature/website-assistant-integration`** exists locally at `17b2e45` (tracking `origin/feature/website-assistant-integration`). Git confirms it is **16 commits ahead** and **0 behind** `main` (`c9be46f`).
- **`feature/m3-admin-operations`** exists locally at `5016f07` (`feat: Add project handoff documentation and current working state`, tracking `origin/feature/m3-admin-operations`). Git confirms it is **12 commits ahead** and **0 behind** `main` (`c9be46f`).
- **Branch relationship:** `git merge-base feature/m3-admin-operations feature/website-assistant-integration` is `5016f07`, and `git rev-list --left-right --count feature/m3-admin-operations...feature/website-assistant-integration` is `0  4`. This confirms `feature/website-assistant-integration` contains all commits from `feature/m3-admin-operations` (`5016f07`) plus 4 additional commits (`cd91802`, `9a208c9`, `85357d0`, `17b2e45`). Neither feature branch has been merged into `main`.

## 5. Completed & Reported Work

These are implementation and audit reports from IDE Agent sessions, not an independent end-to-end production sign-off. Do not assume unverified or offline-mocked checks cover live production behavior.

### A. Earlier foundation work (reported through 22 November 2026)

#### ISS-01 --- Duplicate route cleanup
- Removed duplicate route blocks for selected knowledge and handoff endpoints.
- Added regression tests.
- Agent reported 46 backend tests passing at that stage.

#### M4.1 --- Visitor session authentication
- Added visitor-session storage and token-hash handling.
- Public conversation endpoints and attachments are protected by visitor sessions.
- Uses an HttpOnly cookie, secure settings in production, and a seven-day TTL.
- Added origin/referrer protections and session rotation/revocation.
- Agent reported 56 backend tests passing after hardening.
- Remaining validation: PostgreSQL staging concurrency and cross-domain widget considerations.

#### M4.2 --- Rate limiting and AI spending controls
- Added rate-limit counters/events and AI usage logs.
- Added daily, monthly, and per-session usage controls and reservations.
- Added admin usage summary/settings endpoints and an admin usage page.
- Agent reported 62 backend tests passing, plus lint/build checks at that stage.
- **Production safeguard:** AI spending protection must remain enabled. Verified Gemini input/output pricing must be configured before production. Local `.env` had spending protection disabled because pricing was not configured; do not carry that setting into production.

#### M4.3 --- Privacy and retention
- Added privacy/retention workflows, visitor export, conditional deletion, admin privacy operations, and retention controls.
- Intended retention periods: orphan uploads 24 hours; expired sessions 30 days; inactive conversations 180 days, subject to active lead/handoff and privacy exclusions.
- Active leads/handoffs must not be automatically deleted.
- Agent reported 66 backend tests passing at that stage.
- A later review identified concerns not to assume fixed without an explicit verification report:
  1. Withdrawal of `chat_ai_processing` consent was recorded and later tested in offline privacy tests, but full production enforcement across all paths should be re-verified before launch.
  2. File deletion could commit the database change before unlinking the file; an unlink failure could leave an orphan that normal retention cannot rediscover.
  3. Admin privacy request status transitions and unlink failure handling needed hardening.

#### ISS-06 --- Prompt Manager
- Added prompt versioning, validation, preview/test, approval, publish, rollback, and admin UI.
- Protected core rules remain code-controlled; editable layers handle personality, sales strategy, language, and business context.
- Admin can manage prompts; Operator is read-only.
- Mandatory human-approval triggers must not be removable or disabled by prompt editing.
- Agent reported 81 backend tests passing after concurrency-related hardening, plus lint/build checks.
- Remaining validation: PostgreSQL staging concurrency and frontend E2E coverage. SQLite API contention under concurrent publishing was noted as a concern; PostgreSQL is intended for production.

#### ISS-07 --- Admin User Management
- Added admin user listing, creation, editing, activation/deactivation, password reset, session revocation, and forced password change.
- Admin-only access is enforced by backend authorization.
- Temporary passwords are hashed with Argon2 and must be changed by the user.
- Forced password change is enforced server-side.
- Frontend `/admin/users` page and forced-password-change gate were added.
- Self-demotion/deactivation and self reset/revoke actions are guarded.
- Mid-session 401 handling redirects to login.
- Agent reported 85 backend tests passing after backend hardening, plus frontend lint/build checks.
- Remaining validation: PostgreSQL concurrency and browser E2E tests.

#### ISS-08 --- Frontend testing infrastructure (Phase 1)
- Added Vitest and React Testing Library infrastructure.
- Pinned dependencies: `vitest@2.1.9`, `@vitejs/plugin-react@4.3.4`, `jsdom@25.0.1`, `@testing-library/react@16.1.0`, `@testing-library/jest-dom@6.6.3`, `@testing-library/user-event@14.5.2`.
- Added `frontend/vitest.config.ts`, `frontend/vitest.setup.ts`, and `frontend/tests/unit/smoke.test.tsx`.
- Added `test:unit` and `test:unit:watch` scripts.
- Agent reported the smoke test, lint, and frontend build passing.
- Committed locally on `feature/m3-admin-operations` in commit `193518b` (`test: add frontend unit testing infrastructure`).

### B. Website integration & evaluation work (reported 23 November 2026 on `feature/website-assistant-integration`)

#### Visualization and website preparation (Implemented / Reported)
- Implemented/reported frontend pages:
  - `/system-overview`
  - `/workflow-explorer`
  - `/widget-preview`
- Targeted tests (10 frontend visualization tests) and TypeScript checks passed according to the latest audit report.
- `docs/27-website-integration-progress.md` records the incremental extraction of visitor chat types, API client, `useVisitorChat` hook, and UI components.
- `docs/28-website-integration-specification.md` documents the current REST API contract (under `/api`, no `/api/v1` prefix) and **proposed** outbound webhooks.
- **Important boundaries:**
  - The existing floating widget (`FloatingChatWidget.tsx`) is a **local implementation/preview**, not yet integrated into the actual agency website.
  - Webhooks are **proposed, not implemented**.
  - Cross-site `SameSite=Lax` cookie behavior and private attachment `<img src>` behavior still require hosting-specific validation once domain/hosting arrangements are decided.

#### AI evaluation and contradiction detection (Implemented / Reported Offline)
The IDE Agent reported the following work:
- `EVAL-011` contradiction detection implemented and hardened in `backend/app/sales_intelligence.py`:
  - Field-scoped correction detection.
  - Conflict preservation and resolution.
  - Safe conflict-note serialization with legacy fallback.
  - Alias normalization for common equivalent concepts.
  - Conflict deduplication and reliable note ordering.
  - Lead contact/company synchronization after explicit corrections.
  - Bangla/Banglish correction markers.
  - Bounded additive fact length.
- New unit tests in `backend/tests/test_eval_contradiction_detection.py`.
- Offline `EVAL-001`–`015` regression suite in `backend/tests/test_eval_scenarios.py`.
- Final reported focused backend result: **72 passed, 0 failed**, using **mocked LLM behavior and SQLite**.
- **Important scope note:** This is **offline deterministic and prompt-contract testing**, not live Gemini validation.
- **Known limitation preserved:** Under `EVAL-008`, standalone `"discount"` phrasing without quote or human-handoff keywords relies on prompt refusal (`CORE_SYSTEM_RULES`) rather than automatic handoff detection.

#### Final read-only audit (Reported)
The final read-only audit reported:
- 72 backend tests passed (offline/mocked).
- 10 frontend visualization tests passed.
- TypeScript check passed.
- `git diff --check` passed.
- No critical or high-severity findings reported.
- Live Gemini evaluation and full production build were **not** run.
- `ISS-09` remains **Partial** (offline layer implemented; live Gemini evaluation open).
- `ISS-10` remains **outstanding** (`Not Started` — no fluent-speaker Bangla/Banglish evaluation).
- `M5` remains **Not Started**.
- `M6` remains **Blocked**.

#### GitHub checkpoint
- Local commit `17b2e45` (`test: add sales evaluation regression suite`) committed 6 reviewed files (`backend/app/main.py`, `backend/app/sales_intelligence.py`, `backend/tests/test_eval_contradiction_detection.py`, `backend/tests/test_eval_scenarios.py`, `docs/26-master-milestone-tracker.md`, `docs/29-ai-evaluation-readiness-audit.md`).
- The IDE Agent's non-interactive `git push` initially failed because interactive GitHub credentials were unavailable (`GIT_TERMINAL_PROMPT=0`).
- The user subsequently pushed manually; a GitHub screenshot showed `feature/website-assistant-integration`, Behind: `0`, Ahead: `16` relative to `main`, updated approximately one minute before the screenshot.
- Current Git inspection confirms `feature/website-assistant-integration` exists on GitHub and is synchronized locally with `origin/feature/website-assistant-integration` at `17b2e45`.

## 6. Preserved Uncertainty --- ISS-08 Phase 2 Frontend Admin Tests

### Historical context (22 November 2026)
During ISS-08 Phase 2 on `feature/m3-admin-operations`, four frontend test files were created as untracked files:
- `frontend/tests/unit/admin-auth.test.tsx`
- `frontend/tests/unit/admin-lib.test.ts`
- `frontend/tests/unit/admin-prompts.test.tsx`
- `frontend/tests/unit/admin-users.test.tsx`

The IDE Agent reported 13 tests across those files (`admin-lib.test.ts`, `admin-auth.test.tsx`, `admin-users.test.tsx`, `admin-prompts.test.tsx`), but the first run was interrupted and the agent identified three issues:
1. In `admin-users.test.tsx`, `getByLabelText('Temporary Password')` could match both Temporary Password and Confirm Temporary Password (needed exact accessible-name match).
2. Some error-banner assertions in `admin-users.test.tsx` and `admin-prompts.test.tsx` could run before asynchronous `loadAll()` refreshes finished.
3. Authentication coverage was missing useful cases (normal logout, logout while password change is required, incorrect current password, minimum 10-character password validation, duplicate-submit prevention, login page behavior without unnecessary `/auth/me` request, empty login submission, and Operator forced-password-change behavior).

A scoped correction task was started (`npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx`), and the session was interrupted before that run completed.

### Current state (23 November 2026 inspection)
- Filesystem & Git check confirms all four files (`frontend/tests/unit/admin-auth.test.tsx`, `frontend/tests/unit/admin-lib.test.ts`, `frontend/tests/unit/admin-prompts.test.tsx`, `frontend/tests/unit/admin-users.test.tsx`) now exist and are **tracked in Git** on `feature/website-assistant-integration`.
- `docs/26-master-milestone-tracker.md` lists them under `ISS-08` (`Partial`).
- **However, no final pass/fail completion report for these four admin test files was found in the repository**, and they were **not** run in the latest audit (which only ran the 10 visualization tests).
- **Status:** **Unresolved / Unverified.** Do not assume these four test files pass until they are explicitly run and verified.

## 7. Remaining Roadmap (Ordered, with Dependencies & Blockers)

1. **Resolve and verify the ISS-08 Phase 2 frontend admin tests**
   - Verify `admin-auth.test.tsx`, `admin-lib.test.ts`, `admin-prompts.test.tsx`, and `admin-users.test.tsx` pass and address any remaining assertion/coverage issues noted above.
   - *Dependency:* None (can run immediately in lightweight targeted runs).
2. **Prepare controlled live Gemini evaluation for `EVAL-001`–`015`**
   - Move `ISS-09` / `M5` beyond offline mocked tests to controlled live Gemini verification.
   - *Blocker / Dependency:* Requires valid Gemini API key, configured token-pricing/spending safeguards, and controlled test budget.
3. **Conduct fluent-speaker Bangla/Banglish evaluation (`ISS-10`)**
   - Evaluate naturalness, tone, correction handling, and handoff behavior with fluent speakers across English, Bangla, and Banglish.
   - *Dependency:* Controlled live Gemini evaluation environment.
4. **Establish latency and Gemini token-cost baselines**
   - Measure p50/p95 response latency and configure `LLM_INPUT_COST_PER_1M_TOKENS` / `LLM_OUTPUT_COST_PER_1M_TOKENS` so spending controls reflect real costs.
   - *Dependency:* Live Gemini evaluation traffic.
5. **Obtain owner-approved agency knowledge**
   - Business profile and positioning (including undecided brand name).
   - Four divisions and approved services (currently seeded services are `draft`).
   - Deliverables, exclusions, process, and timelines.
   - Pricing and commercial rules (`ISS-05`).
   - Portfolio, case studies, and testimonials.
   - Sales qualification and handoff rules.
   - *Blocker:* Final service recommendations, commercial guidance, and proposal generation depend on owner-approved knowledge.
6. **Review remaining sales-intelligence and admin improvements**
   - Address `EVAL-008` standalone `"discount"` escalation limitation if deterministic routing is desired, plus any M4.3 unlink/consent edge cases and remaining admin/Playwright E2E (`ISS-08`) gaps.
7. **Obtain the actual agency website repository from the other developer**
   - *Blocker:* External repository is not yet available.
8. **Inspect the website architecture and determine hosting/domain arrangements**
   - *Dependency:* Step 7 (receiving the website repository).
9. **Integrate the existing floating widget through the documented REST API**
   - Connect the website to the backend contract documented in `docs/28-website-integration-specification.md` (and implement webhooks only if confirmed needed).
   - *Dependency:* Steps 7 and 8.
10. **Validate visitor authentication, CORS, cookies, attachments, and privacy across the actual hosting arrangement**
    - Specifically test cross-site `SameSite=Lax` cookie behavior, CORS allowlists, and private attachment `<img src>` loading under the chosen domain/subdomain topology.
    - *Dependency:* Steps 8 and 9.
11. **Complete PostgreSQL staging concurrency, security, retention, spending protection, provider terms, and end-to-end testing**
    - Validate concurrent prompt publishing, admin user management, retention cleanup, spending caps, and full E2E flows on PostgreSQL (not SQLite).
    - *Dependency:* Steps 1–6 and staging environment.
12. **Deploy and perform production acceptance testing**
    - *Dependency:* All M4 security/privacy gates, M5 evaluation gates, owner-approved business knowledge, and M6 website/staging validation.

## 8. Precise Next-Session Starting Point

When resuming in a new ChatGPT conversation or IDE Agent session:

1. **Read this handoff document** (`docs/AI-Sales-Consultant-Project-Handoff-2026-11-22.md`) and check `docs/26-master-milestone-tracker.md`.
2. **Inspect the current repository and Git state** (`git status -sb -u`, `git branch -vv`, `git log -1 --oneline`) before making any changes.
3. **Identify which feature branch the user intends to continue** (`feature/website-assistant-integration`, which is the current HEAD and includes `feature/m3-admin-operations`, versus `feature/m3-admin-operations` itself).
4. **Resolve the ISS-08 Phase 2 uncertainty** without assuming the four `admin-*.test.*` files passed.
5. **Work one small task at a time.**
6. **Review each IDE Agent report completely** before issuing the next task.
7. **Keep verification targeted and incremental** (prefer focused test runs before broad builds).
8. **Never push or merge without explicit user approval.**

### Recommended immediate task (as of 23 November 2026)
After confirming the active branch (`feature/website-assistant-integration`), run **only** the targeted `admin-auth.test.tsx` test first:

```bash
npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx
```

If that passes cleanly, run the four ISS-08 Phase 2 admin unit test files together:

```bash
npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx tests/unit/admin-lib.test.ts tests/unit/admin-prompts.test.tsx tests/unit/admin-users.test.tsx
```

**Why this first:** It is lightweight, requires no Gemini API credentials or external repository, and closes the only unverified test debt carried over from the previous session before moving on to live Gemini evaluation (`M5`) or external website integration (`M6`).

## 9. Project Rules & Working Preferences

- **Never invent the agency brand name or business facts** (services, prices, discounts, guarantees, case studies, or delivery dates).
- **Human approval is required** for final pricing, discounts, final scope, contracts, and commercial promises.
- **Do not create a second chatbot or backend.**
- **Keep website and AI backend integration aligned** with the existing REST API specification (`docs/28-website-integration-specification.md`).
- **Avoid unnecessary dependencies and infrastructure.**
- **Distinguish clearly** between implemented, partial, pending, proposed, and unverified functionality.
- **Keep work incremental** (one focused task at a time).
- **No automatic Git operations** (never commit, push, or merge without explicit user approval).
- **Explain technical steps simply and practically.**
- **Review complete IDE Agent reports before proceeding.**

## 10. Message to start a new ChatGPT conversation

Upload or point ChatGPT to this file, then say:

> Continue the AI Sales Consultant project from this handoff document (`docs/AI-Sales-Consultant-Project-Handoff-2026-11-22.md`, updated 23 November 2026). First, inspect the current Git state and confirm whether we are continuing on `feature/website-assistant-integration` (currently at `17b2e45`). The offline `EVAL-001`–`015` suite and `EVAL-011` contradiction detection were committed and pushed, but ISS-08 Phase 2 (`admin-auth.test.tsx`, `admin-lib.test.ts`, `admin-prompts.test.tsx`, `admin-users.test.tsx`) still has no verified pass/fail report, and live Gemini evaluation (`M5`) and agency website integration (`M6`) remain open. Help me resume with small, low-load steps, starting by verifying the ISS-08 Phase 2 admin tests one targeted command at a time. Do not push or merge without my explicit approval.

------------------------------------------------------------------------

**End of handoff.**

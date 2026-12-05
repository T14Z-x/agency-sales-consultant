# 26 — Master Milestone Tracker

**Date:** 2026-11-23<br>
**Branch:** `feature/website-assistant-integration` (HEAD `85357d0`)<br>
**Stable Checkpoint Tag:** `v0.4.0` (commit `c9be46f` on `main`)<br>
**Canonical Source of Truth:** Audited directly against `backend/` (`migrations/001`–`013`, `app/`, `tests/`), `frontend/app/`, `.github/workflows/ci.yml`, `.env.example`, and [`docs/22-project-audit-report.md`](22-project-audit-report.md).<br>
**Preserved ADRs:** `ADR-001` (agency first), `ADR-002` (website chat first), `ADR-003` (human approval for commercial commitments), `ADR-005` (hosted-first hybrid), `ADR-007` (Gemini adapter), `ADR-008` (local image storage + visual summary).

## Status Definitions

- **Verified:** Implemented, acceptance criteria satisfied, and supported by successful relevant tests or verification.
- **Implemented:** Functionality exists, but complete verification is outstanding.
- **Partial:** Some required functionality exists, but acceptance criteria remain incomplete.
- **Not Started:** No meaningful implementation exists.
- **Blocked:** Cannot proceed because of an unresolved dependency.
- **Deferred:** Intentionally postponed to a later phase.

---

## 1. Milestone Overview

| Milestone | Name | Status | Summary / Blocking Dependencies |
|---|---|---|---|
| **M1** | Foundation & Bilingual Multimodal Chat | **Verified** *(local prototype)* | Core chat, persistence, Gemini adapter, and UI verified locally; fluent Bangla/Banglish quality gate tracked in M5 (`ISS-10`). |
| **M2** | Multi-Division Sales Intelligence | **Partial** | Core extraction, scoring, matching, URL audit, and deterministic `EVAL-011` contradiction detection implemented & unit-tested; seeded services remain `draft` pending owner approval, and live `EVAL-011` multi-turn verification remains open. |
| **M3** | Knowledge, Handoffs & Admin Operations | **Partial** | Phases A & C verified; Phase D & handoffs implemented; `/api/admin/leads*` + `/api/admin/overview` lack route tests; `ISS-05`, `ISS-06` (inspection/plan only), and `ISS-07` are **Not Started**. |
| **M4** | Security, Privacy & Pre-Launch Hardening | **Partial** | M4.1–M4.3 and Admin AI provider configuration are locally verified. Production prerequisites remain (verified pricing, provider terms, retention policy, production-scale staging validation). |
| **M5** | Evaluation & Multilingual Quality Gate | **Not Started** | No `EVAL-001`–`EVAL-015` suite, no fluent-speaker Bangla/Banglish eval, no latency/cost baselines; Vitest + React Testing Library unit tests exist for admin functionality, the visitor chat hook, and extracted visitor-chat UI components, while Playwright E2E and full-page visitor-chat tests remain outstanding. |
| **M6** | Production Deployment & Embeddable Widget | **Blocked** | Blocked on M4 production prerequisites and M5. Only local dev `postgres` compose and CI build checks exist. |

---

## 2. Detailed Milestone Breakdown

### M1 — Foundation & Bilingual Multimodal Chat
- **Status:** **Verified** *(local prototype; not production-ready)*
- **Requirements:** `FR-001`, `FR-005`, `FR-015`, `FR-022` (partial), `NFR-001`, `NFR-007`, `ADR-007`, `ADR-008`
- **Migrations:** `001`–`004`
- **Evidence & Verification:**
  - PostgreSQL persistence for conversations, ordered messages, idempotent `client_message_id`, language preference (`auto`/`en`/`bn`), and 1-per-message image attachments (`backend/tests/test_main.py`: 15 tests pass).
  - Google Gemini adapter (`gemini-3.1-flash-lite`, `store=False`) with schema validation, timeout handling, repeat repair, and vision summary (`backend/tests/test_llm_adapter.py`: 10 tests pass).
  - Visitor chat UI (`frontend/app/page.tsx`) with sage-paper light mode / dark mode, Markdown rendering, recent-chat resumption, and image lightbox (`next lint` + `next build` pass).

### M2 — Multi-Division Sales Intelligence
- **Status:** **Partial**
- **Requirements:** `FR-002`–`FR-013`, `FR-026`, `NFR-010`, `Q-004`
- **Migrations:** `006`, `007`, `008`
- **Implemented & Tested:**
  - `service_catalog` across 4 divisions (`brand-creative`, `digital-growth`, `tech-products`, `ai-automation`), seeded in `draft` status.
  - Evidence-backed `profile_facts`, `leads`, `lead_notes`, safe merge protecting operator-confirmed facts, separate `fit`/`intent`/`readiness` scoring, and deterministic multi-service matching (`backend/tests/test_sales_intelligence.py`: 8 tests pass).
  - Live Website URL Audit (`backend/app/url_audit.py`) with SSRF protection, 5s timeout, and 512 KB cap (`backend/tests/test_url_audit.py`: 4 tests pass).
- **Incomplete Acceptance Criteria:**
  - Business owner has not yet reviewed and approved active services in `/admin/services` (draft services are excluded from recommendations).
  - Profile contradiction/conflict detection (`EVAL-011`) is deterministically implemented (`sales_intelligence.py`, `test_eval_contradiction_detection.py`), with live Gemini multi-turn evaluation and admin conflict badge UI remaining open.

### M3 — Knowledge, Handoffs & Admin Operations
- **Status:** **Partial**
- **Requirements:** `FR-014`, `FR-017`, `FR-018`, `FR-023`, `ADR-003`
- **Migrations:** `005`, `009` *(planned `014+` for Phase B / remaining Phase E)*
- **Component Status:**
  - **Phase A — Admin Auth, Audit & Conversations (`Verified`):** Argon2 cookie auth, `admin`/`operator` RBAC, CSRF origin check, `audit_logs`, `/admin/conversations`, `/admin/conversations/[id]`, `/admin/audit` (`backend/tests/test_admin.py`: 4 tests pass).
  - **Phase C — Service Catalogue & Knowledge Management (`Verified`):** `service_catalog` and `knowledge_documents` (strictly `approved` + `customer_facing` retrieval), `/admin/services`, `/admin/knowledge` (`test_sales_intelligence.py` passes).
  - **Phase D — Leads & Profiles (`Implemented`):** `/api/admin/leads*`, `/admin/leads`, `/admin/leads/[id]` exist; **route-level tests for `/api/admin/leads*` are missing**.
  - **Phase E — Handoffs & Overview Analytics (`Partial`):** `handoff_requests` (`POST /api/conversations/{id}/handoff`, `/api/admin/handoffs*`, `/admin/handoffs`) implemented & tested; `/api/admin/overview` and `/admin` dashboard exist, **but `/api/admin/overview` lacks route-level tests**.
  - **ISS-05 — Proposal & Quotation Approval Workflow (`Not Started`):** `proposal_drafts` table, `/api/admin/proposals*`, and `/admin/proposals` (`ADR-003`) do not exist.
  - **ISS-06 — Live Prompt / Tone Manager (`Implemented` — Phases 1–3 Complete; Phase 4 Docs/E2E Verification Pending):**
    - *Phase 1 Implemented:* Migration `014_create_prompt_versions.sql` (`prompt_versions` table + unverified `draft` baseline seeds for `human` v1 & `classic` v1), `PromptVersion` SQLAlchemy model, `CORE_SYSTEM_RULES` + `assemble_system_instruction()` separation in `backend/app/llm_adapter.py`, and `backend/tests/test_prompt_versions.py`.
    - *Phase 2 Implemented (+ Phase 2.1 & 3.1 Hardened):* `backend/app/prompts_manager.py` (active DB resolver `resolve_active_prompt()` with safe warning logs, `fallback_active`/`fallback_reason` status, deterministic validation/preview/offline test runner, optional live test gating, PostgreSQL `pg_advisory_xact_lock` + SQLite `BEGIN IMMEDIATE` + `FOR UPDATE` + `409` `IntegrityError` handling), migration `015_enforce_single_published_prompt.sql` (`uq_prompt_versions_one_published_per_style` partial unique index), `/api/admin/prompts*` endpoints in `backend/app/admin_routes.py`, `main.py` live resolution with safe fallback, and `backend/tests/test_prompt_management_api.py`.
    - *Phase 3 Implemented:* `frontend/app/admin/prompts/page.tsx` (`/admin/prompts` overview, fallback status banner, locked core rules panel, draft editor, preview, offline/optional live test results, approval/publish/rollback confirmations preserving `409` conflict errors across state refresh, and operator read-only mode), live sidebar link in `frontend/app/admin/layout.tsx`, and typed API contracts in `frontend/app/admin/lib.ts` (`next lint` + `next build` pass; `frontend/tests/unit/admin-prompts.test.tsx` added; PostgreSQL staging concurrency validation and E2E tests remain open).
  - **ISS-07 — Admin User Management (`Implemented` — Phases 1, 1.1 & 2 Complete; PG Staging & E2E Open):**
    - *Phase 1 + 1.1 Backend:* Migration `016_add_admin_must_change_password.sql`, `/api/admin/users*` endpoints and `POST /api/admin/auth/change-password` in `backend/app/admin_routes.py`, mandatory `must_change_password` enforcement (`403 password_change_required`) in `backend/app/admin_auth.py`, PostgreSQL advisory lock + `FOR UPDATE` last-admin protection, self-lockout prevention, session revocation, audit logging, and `backend/tests/test_admin_users.py`.
    - *Phase 2 Frontend:* `frontend/app/admin/users/page.tsx` (`/admin/users` user list, create, edit, activate/deactivate, temporary password reset, session revocation), `admin`-only `Users` sidebar link + mandatory password-change gate in `frontend/app/admin/layout.tsx`, and typed helpers in `frontend/app/admin/lib.ts` (`next lint` + `next build` pass; `frontend/tests/unit/admin-users.test.tsx` added; PostgreSQL staging validation and E2E tests remain open).

### M4 — Security, Privacy & Pre-Launch Hardening *(Critical Launch Gate)*
- **Status:** **Partial** *(local controls implemented & locally tested; production/staging gates remain)*
- **Requirements:** `FR-016`, `NFR-002`–`NFR-006`, `NFR-008`, `docs/12-security-privacy.md`
- **Dependencies:** M1–M3
- **Sub-milestone Status:**
  - **M4.1 — Visitor Conversation Authentication (`ISS-02`) — Verified *(locally)*:** Migration `010_create_visitor_sessions.sql`, `backend/app/visitor_auth.py`, `HttpOnly` `SameSite=lax` `visitor_session` cookie with SHA-256 DB hashing, strict ownership checks, uniform `404` non-disclosure, origin allowlist checks without wildcard `*`, explicit revocation, atomic session rotation, and `credentials: 'include'` (`backend/tests/test_visitor_auth.py`: 10 tests pass).
  - **M4.2 — Rate Limiting & AI Spending Controls (`ISS-03`) — Implemented *(locally tested; production gates open)*:** Migration `011_create_rate_limits_and_ai_usage.sql`, `backend/app/rate_limit.py` (atomic PostgreSQL counters, `429 Retry-After`, trusted proxy handling), `backend/app/usage_controls.py` (serialized `ai_budget_guard`, `ai_usage_logs` reservations & lease recovery, fail-closed token pricing validation, emergency AI pause, per-message & per-session call caps), `llm_adapter.py` usage tracking, `/api/admin/ai-usage/*`, and `/admin/usage` UI (`backend/tests/test_rate_limit_and_usage.py`: 6 tests pass).
  - **M4.3 — Consent, Privacy Notice & Data Retention (`ISS-04`) — Implemented *(locally tested; review remediations complete; policy/terms gates open)*:** Migrations `012_create_consent_and_privacy.sql` & `013_create_storage_deletion_jobs.sql`, `backend/app/retention.py`, English/Bangla AI & Privacy notice, explicit follow-up consent on handoff, visitor JSON export, conditional self-service deletion, complete admin conversation/lead deletion, `/admin/privacy` UI, and dry-run/executable retention cleanup (`backend/tests/test_privacy_and_retention.py`: 6 tests pass).
    - **Independent M4.3 Security Review Remediations (all 3 implemented & tested):**
      1. *AI-processing consent withdrawal enforcement:* `is_ai_processing_consent_withdrawn()` / `AIConsentWithdrawnError` enforced in `llm_adapter.py` before every provider call and in `main.py` (`403 ai_consent_withdrawn`, preserving user message, re-grantable, independent of `contact_follow_up`), plus frontend toggle/re-enable UI.
      2. *Durable, retryable file deletions:* `storage_deletion_jobs` table (`013`) + `enqueue_storage_deletion_jobs()` / `process_storage_deletion_jobs()` isolating per-file errors and retrying on retention runs without exposing raw storage paths.
      3. *Strict `open`-only privacy-request transitions:* `with_for_update()` row lock and `409 Conflict` guard on non-`open` (`completed`/`rejected`) requests in `admin_routes.py`.
  - **Admin AI Provider Configuration — Verified locally:** Reuses migration `018`, encrypted `AIProviderCredential` storage and the runtime resolver; adds Admin-only status, real bounded Gemini connection test, exact-candidate HMAC test-before-activate flow, approved model selection, secret-safe audit history, origin protection, per-Admin test rate limiting, and transaction-level serialization. `/admin/usage` UI is role-gated; API tests, Admin UI tests, and the PostgreSQL 16 serialization test pass. No live Gemini API request was made for this verification. See `docs/11-api-specification.md` for endpoint contracts.
- **Remaining M4 Production Prerequisites (Must Close Before Launch):**
  - **Local dev override:** Local `.env` currently sets `AI_SPENDING_PROTECTION_ENABLED=false` for development convenience; production must keep spending protection enabled (`true`).
  - **Verified Gemini pricing:** `LLM_INPUT_COST_PER_1M_TOKENS` and `LLM_OUTPUT_COST_PER_1M_TOKENS` are unset in `.env` / `.env.example` and must be configured with verified Google Gemini tier rates.
  - **PostgreSQL staging concurrency validation:** `ai_budget_guard` `FOR UPDATE` row locking and rate-limit counters have been tested on SQLite/in-process concurrency (`test_concurrent_budget_reservations_cannot_overspend`) and require staging PostgreSQL concurrency validation.
  - **Provider data-processing terms:** Review and approve Google Gemini API data-processing/privacy terms (`ADR-007`) before sending real prospect data.
  - **Retention policy decisions:** Confirm automated scheduler vs manual `/admin/privacy` retention runs and finalize retention windows for leads and audit logs.

### M5 — Evaluation & Multilingual Quality Gate
- **Status:** **Not Started**
- **Requirements:** `FR-015`, `FR-022`, `docs/13-testing-evaluation.md`
- **Dependencies:** M2 (approved services), M3 (approved knowledge)
- **Audit Findings (Absent):**
  - Automated `EVAL-001`–`EVAL-015` scenario suite (`ISS-09`) does not exist.
  - Fluent-speaker human evaluation of Bangla, Banglish, and English responses (`ISS-10`) has not been performed.
  - Vitest + React Testing Library unit test setup (`test:unit` in `frontend/package.json`) exists with unit coverage for admin (`admin-auth.test.tsx`, `admin-lib.test.ts`, `admin-prompts.test.tsx`, `admin-users.test.tsx`), `smoke.test.tsx`, the visitor chat hook (`use-visitor-chat.test.ts`, 8 passing), and extracted visitor-chat UI components (`formatted-message.test.tsx`, `chat-icon.test.tsx`, `handoff-card.test.tsx`, `message-list.test.tsx`, `chat-composer.test.tsx`; 25 passing), while Playwright E2E and full `page.tsx` integration tests remain outstanding (`ISS-08`).
  - Measured p50/p95 latency, error rate, and token cost baselines do not exist.

### M6 — Production Deployment & Embeddable Widget
- **Status:** **Blocked** *(blocked on M4 production prerequisites and M5 quality gate)*
- **Requirements:** `FR-001`, `NFR-008`–`NFR-010`, `docs/09-system-architecture.md`, `docs/17-full-functionality-checklist.md`
- **Audit Findings:**
  - **Present (Dev/CI only):** `docker-compose.yml` (local `postgres:16-alpine` container only) and `.github/workflows/ci.yml` (CI backend pytest + frontend build).
  - **Absent:** Production `Dockerfile`s, HTTPS/TLS termination, separate staging/production environments, PostgreSQL backup & verified restore drill, structured monitoring/alerting, and embeddable website chat widget loader restricted to registered site IDs/domains (`ISS-11`).

#### Website Integration Preparation — In Progress
- **Completed Steps (Phases 1–5.2 committed through `9a208c9`; Phase 5.3–5.4 docs uncommitted on `feature/website-assistant-integration`, 7 targeted test files / 37 tests, `tsc --noEmit` & `git diff --check` pass):**
  - Phase 1: Extract shared visitor chat types and copy (`frontend/lib/visitor-chat/types.ts`, `frontend/lib/visitor-chat/copy.ts`) — **completed**.
  - Phase 2: Extract visitor API functions into `frontend/lib/visitor-chat/api.ts` — **completed**.
  - Phase 3: Extract visitor chat state and logic into `frontend/lib/visitor-chat/useVisitorChat.ts` — **completed**.
  - Phase 3.1: Add focused hook tests (`frontend/tests/unit/use-visitor-chat.test.ts`) — **completed**; 8 tests passed.
  - Phase 4.0–4.5: Extract reusable visitor chat UI components (`FormattedMessage.tsx`, `ChatIcon.tsx`, `HandoffCard.tsx`, `MessageList.tsx`, `ChatComposer.tsx` in `frontend/components/visitor-chat/`) + unit tests — **completed** (page-level sidebar, theme, privacy modal, lightbox, and drag/drop remain in `frontend/app/page.tsx`).
  - Phase 5.0–5.4: Implement `FloatingChatWidget.tsx` + `FloatingChatWidget.module.css` + `floating-chat-widget.test.tsx`, add local `/widget-preview` route (`HTTP 200`), complete backend integration audit, and write [`docs/28-website-integration-specification.md`](28-website-integration-specification.md) — **completed**.
- **Planned Next Steps (Pending):**
  - External embed loader / `/embed` route and outbound webhook implementation (pending owner decisions).
  - Phase 6: Integrate with the separate agency website repository when access becomes available.
  - Complete deployment, production validation, and hosting-specific configuration and security validation (cross-origin `CORS`/`SameSite` cookies, TLS, M4/M5 gates).

---

## 3. Git & Verification Context

- **Current Development Branch:** `feature/website-assistant-integration` (HEAD `85357d0`; see [`docs/27-website-integration-progress.md`](27-website-integration-progress.md))
- **Stable Checkpoint Tag:** `v0.4.0` (`c9be46f` on `main`)
- **CI Workflow (`.github/workflows/ci.yml`):** Runs `python -m pytest -q` (backend) and `npm run build` (frontend) on `main` pushes/PRs. *(Note: `test_privacy_and_retention.py` was updated on `main`/`c9be46f` to record `AIUsageLog` deterministically when `LLM_API_KEY` is unset in CI.)*
- **Latest Observed Local Verification (on `feature/m3-admin-operations`):**
  - `cd backend && LLM_API_KEY="" python -m pytest -q` → **68 passed, 762 warnings in 12.25s** (`test_admin.py`: 4, `test_llm_adapter.py`: 10, `test_main.py`: 15, `test_privacy_and_retention.py`: 6, `test_rate_limit_and_usage.py`: 6, `test_sales_intelligence.py`: 8, `test_url_audit.py`: 4, `test_visitor_auth.py`: 10 — note: 63 functions + 5 parametrized cases = 68 collected tests).
  - `npm --prefix frontend run lint` → **passed** (`No ESLint warnings or errors`).
  - `npm --prefix frontend run build` → **passed** (`14/14` routes built).

---

## 4. Outstanding Issues & Tracking Register

| ID | Outstanding Issue | Target Milestone | Status | Source / Notes |
|---|---|---|---|---|
| **ISS-01** | Duplicate routes in `backend/app/admin_routes.py` | **M3** | **Verified** | Removed duplicate block (`test_no_duplicate_api_routes_registered` passes) |
| **ISS-02** | Visitor conversation endpoint authentication | **M4.1** | **Verified** *(local)* | `010_create_visitor_sessions.sql`, `visitor_auth.py`, `test_visitor_auth.py` |
| **ISS-03** | Rate limiting, token caps, and model spending controls | **M4.2** | **Implemented** *(staging/pricing open)* | `011_create_rate_limits_and_ai_usage.sql`, `rate_limit.py`, `usage_controls.py`, `/admin/usage`, `test_rate_limit_and_usage.py` |
| **ISS-04** | Consent persistence, privacy notice, and data retention/deletion | **M4.3** | **Implemented** *(terms/policy open)* | `012` & `013` migrations, `retention.py`, `/admin/privacy`, `test_privacy_and_retention.py` |
| **ISS-05** | Commercial proposal & quotation approval workflow (`proposal_drafts` + `/admin/proposals`) | **M3** (Phase E) | **Not Started** | `ADR-003`, `docs/19` |
| **ISS-06** | Admin live prompt/tone management (`prompt_versions`, `app_settings` + `/admin/prompts`) | **M3** (Phase B) | **Implemented** *(Phases 1–3.1 complete; PG staging concurrency & E2E open)* | `014` & `015` migrations, `prompts_manager.py`, `/api/admin/prompts*`, `/admin/prompts` UI, 81 backend tests + `admin-prompts.test.tsx` + `next lint`/`build` pass |
| **ISS-07** | Admin user management UI (`/admin/users` + `/api/admin/users`) | **M3** (Phase E) | **Implemented** *(Phases 1–2 complete; PG staging & E2E open)* | `016`, `/api/admin/users*`, `must_change_password` enforcement, `/admin/users` UI, `test_admin_users.py` + `admin-users.test.tsx` + `next lint`/`build` |
| **ISS-08** | Frontend automated tests (component + Playwright E2E) | **M5** | **Partial** | Vitest + RTL `test:unit` exists (`admin-auth.test.tsx`, `admin-lib.test.ts`, `admin-prompts.test.tsx`, `admin-users.test.tsx`, `smoke.test.tsx`, `use-visitor-chat.test.ts` [8 passing], and extracted visitor-chat component tests `formatted-message`, `chat-icon`, `handoff-card`, `message-list`, `chat-composer` [25 passing]); Playwright E2E and full `page.tsx` integration tests remain outstanding |
| **ISS-09** | Automated AI evaluation suite (`EVAL-001`–`EVAL-015`) | **M5** | **Partial** | Offline regression suite (`test_eval_scenarios.py`, `test_eval_contradiction_detection.py`) covers `EVAL-001`–`015` deterministically; live Gemini evaluation remains open |
| **ISS-10** | Bangla & Banglish live response quality evaluation with fluent speakers | **M5** | **Not Started** | `FR-022`, `milestone.md` |
| **ISS-11** | Production deployment topology, TLS, monitoring, backups, and embeddable widget | **M6** | **Blocked** | `docs/09`, `docs/12` (blocked on M4 & M5) |

---

## 5. Explicitly Deferred (Post-Launch / Phase 7)

- Multi-agency SaaS tenancy and billing (`FR-025`, `ADR-001`) — **Deferred**
- WhatsApp and Email channel adapters (`FR-024`, `ADR-002`) — **Deferred**
- Calendar booking and CRM integrations (`FR-019`, `FR-020`) — **Deferred**
- pgvector semantic RAG (`docs/08-knowledge-base-rag.md`) — **Deferred**
- LangGraph workflow migration and Ollama local model routing (`AGENTS.md`, `ADR-005`) — **Deferred**

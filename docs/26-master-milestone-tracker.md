# 26 — Master Milestone Tracker

**Date:** 2026-11-22<br>
**Canonical Source of Truth:** Based on [`docs/22-project-audit-report.md`](22-project-audit-report.md), actual migrations (`001`–`009`), backend/frontend code, and test evidence.<br>
**Preserved ADRs:** `ADR-001` (agency first), `ADR-002` (website chat first), `ADR-003` (human approval for commercial commitments), `ADR-005` (hosted-first hybrid), `ADR-007` (Gemini adapter), `ADR-008` (local image storage + visual summary).

**Status Vocabulary:**
- `planned`: documented/scoped, not yet built.
- `implemented`: code/migrations exist, but full acceptance criteria or end-to-end verification remain incomplete.
- `verified`: implemented and backed by passing automated tests (or explicit human review where required).

---

## 1. Milestone Overview

| Milestone | Name | Status | Blocking Dependencies |
|---|---|---|---|
| **M1** | Foundation & Bilingual Multimodal Chat | `verified` (local prototype) | None |
| **M2** | Multi-Division Sales Intelligence | `implemented` (needs service approvals + eval) | M1; owner approval of draft services in `/admin/services` |
| **M3** | Knowledge, Handoffs & Admin Operations | `implemented` (partial — Phase B & remaining E `planned`) | M1, M2 |
| **M4** | Security, Privacy & Pre-Launch Hardening | `implemented` *(M4.1–M4.3 locally verified; staging concurrency, Gemini pricing & provider terms remain)* | M1–M3 |
| **M5** | Evaluation & Multilingual Quality Gate | `planned` | M2 (approved services), M3 (approved knowledge) |
| **M6** | Production Deployment & Embeddable Widget | `planned` | **Blocked on M4 and M5** |

---

## 2. Detailed Milestone Breakdown

### M1 — Foundation & Bilingual Multimodal Chat
- **Status:** `verified` (local prototype; not production-ready)
- **Requirements:** `FR-001`, `FR-005`, `FR-015`, `FR-022` (partial), `NFR-001`, `NFR-007`, `ADR-007`, `ADR-008`
- **Migrations:** `001`–`004`
- **Acceptance Criteria & Verification:**
  - PostgreSQL persistence for conversations, ordered messages, idempotent `client_message_id`, language preference (`auto`/`en`/`bn`), and 1-per-message image attachments (`test_main.py`).
  - Google Gemini adapter (`gemini-3.1-flash-lite`, `store=False`) with schema validation, timeout handling, repeat repair, and vision summary (`test_llm_adapter.py`).
  - Visitor chat UI (`frontend/app/page.tsx`) with light/dark theme, Markdown rendering, recent-chat resumption, and image lightbox (`next lint` + `next build` pass).

### M2 — Multi-Division Sales Intelligence
- **Status:** `implemented` (code & unit tests exist; business approvals & AI evaluation pending)
- **Requirements:** `FR-002`–`FR-013`, `FR-026`, `NFR-010`, `Q-004`
- **Migrations:** `006`, `007`, `008`
- **Implemented:**
  - `service_catalog` across 4 divisions (`brand-creative`, `digital-growth`, `tech-products`, `ai-automation`), seeded in `draft` status.
  - Evidence-backed `profile_facts`, `leads`, `lead_notes`, safe merge protecting operator-confirmed facts, separate `fit`/`intent`/`readiness` scoring, and deterministic multi-service matching (`test_sales_intelligence.py`).
  - Live Website URL Audit (`backend/app/url_audit.py`) with SSRF protection, 5s timeout, and 512 KB cap (`test_url_audit.py`).
- **Remaining Acceptance Criteria:**
  - Owner reviews and approves active services in `/admin/services` (draft services are never recommended).
  - Add profile contradiction/conflict detection (`EVAL-011`).

### M3 — Knowledge, Handoffs & Admin Operations
- **Status:** `implemented` (Phases A, C, D, partial E) / `planned` (Phase B, remaining E)
- **Requirements:** `FR-014`, `FR-017`, `FR-018`, `FR-023`, `ADR-003`
- **Migrations:** `005`, `009` (future `010+` for `app_settings` and `proposal_drafts`)
- **Implemented:**
  - Argon2 cookie auth, `admin`/`operator` RBAC, audit logging (`test_admin.py`).
  - `knowledge_documents` (strictly `approved` + `customer_facing` retrieval) and `handoff_requests` (`POST /api/conversations/{id}/handoff` + `/admin/handoffs`).
  - Admin UI: `/admin`, `/admin/conversations`, `/admin/leads`, `/admin/services`, `/admin/knowledge`, `/admin/handoffs`, `/admin/audit`.
- **Remaining Acceptance Criteria:**
  - Implement Phase B: Live Prompt / Tone Manager (`app_settings` + `/admin/prompts`).
  - Implement Phase E: `proposal_drafts` commercial approval workflow (`ADR-003`) and `/admin/users` account management.
  - Add route-level tests for `/api/admin/leads*` and `/api/admin/overview`.

### M4 — Security, Privacy & Pre-Launch Hardening *(Critical Launch Gate)*
- **Status:** `implemented` (M4.1, M4.2, and M4.3 locally verified; production prerequisites remain before launch)
- **Requirements:** `FR-016`, `NFR-002`–`NFR-006`, `NFR-008`, `docs/12-security-privacy.md`
- **Dependencies:** M1–M3
- **Completed:**
  - **M4.1 — Visitor Conversation Authentication (`verified`):** Migration `010_create_visitor_sessions.sql`, `backend/app/visitor_auth.py`, `HttpOnly` `SameSite=lax` `visitor_session` cookie with SHA-256 DB hashing, strict ownership checks, uniform `404` non-disclosure, origin allowlist checks without wildcard `*`, explicit revocation, atomic session rotation, and `credentials: 'include'` in `frontend/app/page.tsx` (`test_visitor_auth.py` passes).
  - **M4.2 — Rate Limiting & AI Spending Controls (`verified`):** Migration `011_create_rate_limits_and_ai_usage.sql`, `backend/app/rate_limit.py` (atomic PostgreSQL counters, `429 Retry-After`, trusted proxy `X-Forwarded-For` handling), `backend/app/usage_controls.py` (serialized budget guard, `ai_usage_logs` reservations & lease recovery, fail-closed token pricing validation, emergency AI pause, per-message & per-session call caps), `llm_adapter.py` usage tracking across extraction/reply/vision/repair, `/api/admin/ai-usage/*` + `/admin/usage` UI, and frontend `429`/`503` handling (`test_rate_limit_and_usage.py` passes).
  - **M4.3 — Consent, Privacy Notice & Data Retention (`verified`):** Migrations `012_create_consent_and_privacy.sql` & `013_create_storage_deletion_jobs.sql`, `backend/app/retention.py`, English/Bangla AI & Privacy notice, enforced `chat_ai_processing` withdrawal, explicit follow-up consent on handoff, visitor JSON export, conditional self-service deletion, complete admin conversation/lead deletion, durable `storage_deletion_jobs` retry queue, strict `open`-only privacy-request transitions (`409` otherwise), `/admin/privacy` UI, and dry-run/executable retention cleanup (`test_privacy_and_retention.py` + backend pytest + `next lint` & `next build` pass).
- **Remaining Production Prerequisites:**
  - **M4.2 production prerequisites:** Configure verified Gemini token pricing (`LLM_INPUT_COST_PER_1M_TOKENS`, `LLM_OUTPUT_COST_PER_1M_TOKENS`) and complete PostgreSQL staging concurrency validation for `ai_budget_guard` row locking.
  - Provider data-processing terms reviewed and approved before sending real prospect data.
  - Policy decision on automated scheduler vs manual `/admin/privacy` retention runs and retention windows for leads/audit logs.

### M5 — Evaluation & Multilingual Quality Gate
- **Status:** `planned`
- **Requirements:** `FR-015`, `FR-022`, `docs/13-testing-evaluation.md`
- **Dependencies:** M2 (approved services), M3 (approved knowledge)
- **Acceptance Criteria:**
  - Automated `EVAL-001`–`EVAL-015` scenario suite (no fabricated pricing/commitments, prompt-injection resistance, uncertainty handling).
  - Fluent-speaker human evaluation of Bangla, Banglish, and English conversations.
  - Frontend automated tests (unit/component and Playwright E2E smoke suite).
  - Measured p50/p95 latency, error rate, and token cost baselines.

### M6 — Production Deployment & Embeddable Widget
- **Status:** `planned`
- **Requirements:** `FR-001`, `NFR-008`–`NFR-010`, `docs/09-system-architecture.md`, `docs/17-full-functionality-checklist.md`
- **Dependencies:** **M4 and M5 must pass first**
- **Acceptance Criteria:**
  - Production Docker deployment with HTTPS/TLS, separate staging/production environments, PostgreSQL backups + verified restore drill, and operational monitoring/alerting.
  - Embeddable website chat loader restricted to registered site IDs/domains.

---

## 3. Outstanding Issues & Tracking Register

All items below are **tracked for future work** (not implemented during documentation reconciliation):

| ID | Outstanding Issue | Target Milestone | Source / Notes |
|---|---|---|---|
| **ISS-01** | Duplicate routes in `backend/app/admin_routes.py` (`/knowledge/{doc_id}*` and `/handoffs*` defined twice) | **M3** (`resolved` / `verified`) | Removed misplaced duplicate block (`test_no_duplicate_api_routes_registered` + knowledge/handoff regression tests pass) |
| **ISS-02** | Visitor conversation endpoint authentication (currently UUID-only access on `/api/conversations/{id}*`) | **M4.1** (`resolved` / `verified`) | `010_create_visitor_sessions.sql`, `visitor_auth.py`, `test_visitor_auth.py` (54 backend tests + frontend lint/build pass) |
| **ISS-03** | Rate limiting, token caps, and model spending controls | **M4.2** (`resolved` / `verified`) | `011_create_rate_limits_and_ai_usage.sql`, `rate_limit.py`, `usage_controls.py`, `/admin/usage`, `test_rate_limit_and_usage.py` (62 backend tests + frontend lint/build pass) |
| **ISS-04** | Consent persistence (`consent_records`), privacy notice, and data retention/deletion automation | **M4.3** (`resolved` / `verified`) | `012_create_consent_and_privacy.sql`, `retention.py`, `/admin/privacy`, `test_privacy_and_retention.py` (66 backend tests + frontend lint/build pass) |
| **ISS-05** | Commercial proposal & quotation approval workflow (`proposal_drafts` table + `/admin/proposals`) | **M3** (Phase E) | `ADR-003`, `docs/19` |
| **ISS-06** | Admin live prompt/tone management (`app_settings` + `/admin/prompts`) | **M3** (Phase B) | `docs/19` |
| **ISS-07** | Admin user management UI (`/admin/users` + `/api/admin/users`) | **M3** (Phase E) | `docs/19` |
| **ISS-08** | Frontend automated tests (component + Playwright E2E) | **M5** | Only `next lint` & `next build` exist today |
| **ISS-09** | Automated AI evaluation suite (`EVAL-001`–`EVAL-015`) | **M5** | `docs/13-testing-evaluation.md` |
| **ISS-10** | Bangla & Banglish live response quality evaluation with fluent speakers | **M5** | `FR-022`, `milestone.md` |
| **ISS-11** | Production deployment topology, TLS, structured monitoring, and PostgreSQL backup/restore strategy | **M6** | `docs/09`, `docs/12` |

---

## 4. Explicitly Deferred (Post-Launch / Phase 7)

- Multi-agency SaaS tenancy and billing (`FR-025`, `ADR-001`)
- WhatsApp and Email channel adapters (`FR-024`, `ADR-002`)
- Calendar booking and CRM integrations (`FR-019`, `FR-020`)
- pgvector semantic RAG (`docs/08-knowledge-base-rag.md`)
- LangGraph workflow migration and Ollama local model routing (`AGENTS.md`, `ADR-005`)

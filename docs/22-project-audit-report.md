# 22 — Existing Project Audit & Documentation Reconciliation Report

**Date:** 2026-11-22<br>
**Audit Scope:** Full inspection of `AGENTS.md`, `README.md`, `milestone.md`, `ai-instructions/`, `docs/` (`00`–`21`, `Services_and_Capabilities_v1.md`, `decisions/`), `backend/` (`app/`, `migrations/`, `tests/`), `frontend/` (`app/`), `docker-compose.yml`, and `.env.example`.<br>
**Status:** Draft audit report awaiting owner approval before structural documentation updates or starting the next milestone.

---

## 1. Actual Implementation Status Matrix

### A. Implemented and Verified (with automated tests + migrations)

| Feature / Area | Code & Migration Evidence | Test Evidence |
|---|---|---|
| **Core Chat API & Persistence** (`FR-001`, `FR-005`) | `backend/app/main.py`, `backend/app/models.py`, migrations `001`–`003` | `backend/tests/test_main.py` (conversation create, ordered messages, duplicate `client_message_id` idempotency, language persistence, 404/422 validation) |
| **Google Gemini Adapter & Validation** (`FR-015`, `NFR-001`, `NFR-007`) | `backend/app/llm_adapter.py` (`gemini-3.1-flash-lite`, `store=False`, timeout, repeat repair, prompt presets `prompts/human.md` & `prompts/classic.md`) | `backend/tests/test_llm_adapter.py` (10 mocked provider tests covering schema validation, timeouts, repeat repair, language, vision, prompt style) |
| **Image Upload & Vision Summary** (`ADR-008`) | `backend/app/storage.py`, `POST/GET .../attachments`, migration `004` | `backend/tests/test_main.py` (magic-byte check, SVG/spoof rejection, 5 MB cap, `visual_summary` follow-up reuse) |
| **Admin Auth, RBAC & Audit Log** (`FR-018`, `NFR-003`) | `backend/app/admin_auth.py`, `backend/create_admin.py`, migration `005` | `backend/tests/test_admin.py` (401 unauthenticated, login/logout/revocation, operator vs admin 403, delete + file cleanup + audit log) |
| **Multi-Division Service Catalogue & Approval** (`Q-004`) | `ServiceCatalog` model, migrations `006` & `008`, `/api/admin/services*` | `backend/tests/test_sales_intelligence.py` (`test_service_catalog_rbac_and_approval_lifecycle`) |
| **Fact Extraction, Safe Merge & Multi-Service Matching** (`FR-003`, `FR-004`, `FR-006`, `FR-008`) | `backend/app/sales_intelligence.py`, migration `007` (`leads`, `profile_facts`, `lead_notes`) | `backend/tests/test_sales_intelligence.py` (extraction schema, operator-fact protection, multi-division match, no forced match on missing facts) |
| **Approved Knowledge Base & Handoff Queue** (`FR-012`, `FR-014`) | `KnowledgeDocument` & `HandoffRequest` models, migration `009`, `POST .../handoff`, `/api/admin/knowledge*`, `/api/admin/handoffs*` | `backend/tests/test_sales_intelligence.py` (`test_knowledge_base_grounding_and_handoff_workflow`) |
| **Live Website URL Audit Skill** *(Undocumented)* | `backend/app/url_audit.py`, wired in `backend/app/main.py` & `backend/app/sales_intelligence.py` | `backend/tests/test_url_audit.py` (4 unit tests with `httpx.MockTransport`: URL extraction, SSRF blocks, HTML parsing, 403/non-HTML handling) |

### B. Implemented but Not Fully Tested

| Feature / Area | What Exists | Testing Gap |
|---|---|---|
| **Customer Chat Frontend (`/`)** | `frontend/app/page.tsx`, `frontend/app/globals.css`: theme toggle, language selector, recent chats (`localStorage`), Markdown rendering, image upload/lightbox, "Talk to team" handoff card | Only `next lint` and `next build` run; **zero** automated frontend unit or Playwright E2E tests |
| **Admin Console UI (`/admin/*`)** | Pages for `login`, `overview`, `conversations`, `conversations/[id]`, `leads`, `leads/[id]`, `services`, `knowledge`, `handoffs`, `audit` | Backend APIs tested in `test_admin.py` / `test_sales_intelligence.py`, but **no** automated UI tests; **no** route-level tests for `/api/admin/leads*`, `/api/admin/overview`, or `/api/admin/handoffs*` edge cases |
| **Multilingual Bangla / Banglish Quality** (`FR-022`) | Prompt rules + `preferred_language` (`auto`/`en`/`bn`) | No automated `EVAL-*` suite and no documented fluent-speaker review |

### C. Partially Implemented

| Feature / Area | What Exists | What Is Missing |
|---|---|---|
| **Lead Qualification & Scoring** (`FR-006`, `FR-009`) | Deterministic `fit_level`, `intent_level`, `readiness_level`, `recommendation_confidence`, and `requires_technical_review` | No formal numeric/explainable `profile_completeness` percentage exposed consistently, and no conflict-flagging UI (`EVAL-011`) when prospect contradicts an earlier fact |
| **Sales Summary & Handoff Payload** (`FR-013`, `docs/06-sales-workflow.md`) | `HandoffRequest` stores reason, contact details, and status; lead detail shows facts + matched services | No structured **generated sales brief / handoff summary** persisted on handoff creation (as specified in `docs/06-sales-workflow.md`) |
| **Admin & Operator Dashboard (`docs/19-admin-dashboard-plan.md`)** | Phase A (Conversations/Audit), Phase C (Services/Knowledge), Phase D (Leads), partial Phase E (Handoffs, Overview) | Missing **Phase B** (Live Prompt Editor `/admin/prompts` + `app_settings` table), **Phase E** (`proposal_drafts`, `/admin/users` account management) |
| **Security & Privacy (`docs/12-security-privacy.md`)** | Admin cookie auth (`argon2` + `HttpOnly` + `SameSite=lax` + Origin check), SSRF guard on `url_audit.py`, `store=False` | **Missing:** Visitor session tokens (`GET/POST /api/conversations/{id}` is accessible to anyone with the UUID), API rate limiting, token/spend caps, privacy notice/consent persistence (`consent_records`), retention/orphan-file cleanup |

### D. Documented but Not Implemented

- **LangGraph / LangChain Orchestration** (`AGENTS.md`, `docs/09-system-architecture.md`): Backend uses direct procedural Python (`main.py` → `sales_intelligence.py` → `llm_adapter.py`), not LangGraph.
- **Proposal & Quotation Management (`ADR-003`, `proposal_drafts` in `docs/19-admin-dashboard-plan.md`)**: No `proposal_drafts` table, API, or `/admin/proposals` approval workflow exists.
- **Live Prompt / Tone Manager (`docs/19-admin-dashboard-plan.md` Phase B)**: No `app_settings` table, `/api/admin/prompts*`, or `/admin/prompts` UI.
- **Admin User Management UI (`docs/19-admin-dashboard-plan.md` Phase E)**: Only CLI `create_admin.py` exists; no `/api/admin/users` or `/admin/users`.
- **pgvector / Semantic RAG (`docs/08-knowledge-base-rag.md`)**: Knowledge retrieval uses keyword/ILike matching in `sales_intelligence.py`, no `knowledge_chunks` or embeddings.
- **Consent Records (`FR-016`, `docs/10-database-design.md`)**: No `consent_records` table or UI notice.
- **Ollama Local Model Adapter (`AGENTS.md`, `.env.example`, `ADR-005`)**: `.env.example` has `OLLAMA_BASE_URL`/`OLLAMA_MODEL`, but `llm_adapter.py` only supports `google`.
- **Automated Evaluation Suite (`EVAL-001`–`EVAL-015` in `docs/13-testing-evaluation.md`)**: Documented in `docs/13`, not implemented.
- **Deferred Phase 7 / Milestone 5 Features**: Embeddable multi-site JS widget, calendar booking (`FR-019`), CRM sync (`FR-020`), WhatsApp/email (`FR-024`), SaaS multi-tenancy (`FR-025`).

### E. Not Documented (Code Exists Without Spec)

1. **Live Website URL Audit (`backend/app/url_audit.py`, `backend/tests/test_url_audit.py`)**: Not in `docs/03`, `docs/11`, `docs/12`, `milestone.md`, or `README.md`.
2. **Customer Chat UI Enhancements (`frontend/app/page.tsx`)**: LocalStorage `recentChats` history + resume, `FormattedMessage` Markdown renderer, and always-available "Talk to team" manual handoff trigger.

---

## 2. Codebase Defect Found During Inspection

- **Duplicate routes in `backend/app/admin_routes.py`:**
  - `@router.patch("/knowledge/{doc_id}")`, `/approve`, `/archive` appear twice (lines `1076–1144` and `1402–1470`).
  - `@router.get("/handoffs")` and `@router.patch("/handoffs/{handoff_id}")` appear twice (lines `1188–1201` and `1514–1527`).

---

## 3. Documentation Gap Analysis (All 10 Focus Areas)

### Cross-Cutting Documentation Issues
- **Conflicting Product Scope:** `README.md` (line 116), `AGENTS.md`, `ai-instructions/project-context.md`, `docs/00`, `docs/02`, and `docs/16` still describe a **website development agency with 9 services**, conflicting with `docs/20`, `docs/21`, `Services_and_Capabilities_v1.md`, `prompts/*.md`, and the 4-division codebase.
- **Outdated Status & Stale Claims:**
  - `README.md` lines 88–92 claim *"This workspace has not been committed or pushed"* (it is already pushed to `origin/main`).
  - `milestone.md` is still titled `# Milestone 1 — Development Foundation` (`Status: In progress`) despite containing Milestones 1–3 work, and omits the URL Audit and Chat UI polish.
  - `docs/17-full-functionality-checklist.md` still has `[ ]` unchecked for service catalogue, profile extraction, knowledge retrieval, admin dashboard, and handoff queue.
  - `docs/19-admin-dashboard-plan.md` header says *"Phase A implemented... Phases B–E remain planned"* even though Phases C, D, and half of E are implemented, and its migration numbers (`006`=`app_settings`, `007`=`service+knowledge`, `008`=`leads`, `009`=`handoffs+proposals`) **conflict** with actual migrations (`006`=`service_catalog`, `007`=`leads`, `008`=`divisions`, `009`=`knowledge+handoffs`).
- **Sensitive/Unconfirmed Naming:** `docs/20-sora-studio-expansion-plan.md` filename contains `sora-studio` despite the brand name being unconfirmed.

### Area-by-Area Gap Summary
1. **Business Service Catalogue:** Implemented across 4 divisions (`006` + `008`), but all seeded services are `draft` until approved; `docs/00`/`02` still list 9 website-only services.
2. **Lead Qualification & Scoring:** Implemented in `sales_intelligence.py`, but lacks contradiction/conflict-flagging (`EVAL-011`) and explicit completeness formula documentation matching actual code.
3. **Customer Identity & Lifecycle:** `leads` maps 1:1 to `conversation_id` (`UNIQUE FK`), whereas `docs/10-database-design.md` specifies `contacts` → multiple `leads` → multiple `conversations` (returning-customer identity is missing).
4. **Proposal & Quotation Management (`ADR-003`):** Documented in `ADR-003` and `docs/19`, **not implemented** (`proposal_drafts` missing).
5. **Admin Dashboard & Human Handoff:** Core inbox, leads, services, knowledge, handoffs, and audit exist; missing live prompt editor (`/admin/prompts`), user management (`/admin/users`), and duplicate route cleanup.
6. **Knowledge-Base Governance:** `knowledge_documents` with `draft`/`approved`/`archived` and `customer_facing`/`internal_only` is implemented; missing ingestion pipeline, chunking/pgvector, and expiry/review dates (`docs/08`).
7. **Security & Privacy:** Admin auth is strong, URL audit has SSRF protection; **critical pre-launch gaps remain** (no visitor session auth on `/api/conversations/{id}*`, no rate limiting, no `consent_records`, no data export/deletion endpoint for visitors, no retention cleanup).
8. **Production Deployment & Monitoring:** Only local `docker-compose.yml` (Postgres only) exists. No production Dockerfiles, reverse proxy/TLS, Redis, backup/restore runbook, spend limits, or structured metrics/alerting (`NFR-002`, `NFR-006`, `NFR-008`).
9. **Analytics & Business KPIs:** `/api/admin/overview` provides 7-day counts + language breakdown; missing conversion funnel KPIs (qualification rate, handoff resolution time, token/cost telemetry, recommendation acceptance).
10. **Testing & AI Evaluation:** 44 mocked backend tests exist; **missing** `EVAL-001`–`EVAL-015` automated suite, Bangla/Banglish fluent-speaker review, and frontend/E2E tests.

---

## 4. Master Milestone Tracker Proposal (For Approval)

*(Preserves all accepted ADRs: `ADR-001` single-agency first, `ADR-002` website chat first, `ADR-003` human approval for commercial commitments, `ADR-005` hosted-first hybrid, `ADR-007` Gemini adapter, `ADR-008` image storage + visual summary.)*

| Milestone | Scope | Current Status | Key Remaining Work / Exit Gate |
|---|---|---|---|
| **M1 — Foundation & Bilingual Multimodal Chat** | FastAPI, Next.js, Postgres, Gemini adapter, idempotency, language modes, image vision | **Done (Local Prototype)** | None for local prototype |
| **M2 — Multi-Division Sales Intelligence** | 4-division catalogue (`006`/`008`), profile extraction (`007`), fit/intent/readiness, multi-service matching, **Live URL Audit** | **Implemented (Needs Approval + Eval)** | Approve real services in `/admin/services`; add conflict flagging (`EVAL-011`); document URL Audit |
| **M3 — Knowledge, Handoffs & Admin Operations** | Admin auth/RBAC (`005`), Knowledge Base (`009`), Handoff Queue (`009`), Conversations/Leads/Services UI | **Mostly Implemented** | Fix duplicate routes in `admin_routes.py`; add **Phase B** (`/admin/prompts` + `app_settings`) & **Phase E** (`proposal_drafts` for `ADR-003`, `/admin/users`) |
| **M4 — Security, Privacy & Pre-Launch Hardening** *(Critical Gate)* | Visitor session tokens, rate limiting, token/spend caps, `consent_records`, retention/orphan-upload cleanup, privacy notice | **Not Started** | **Dependency:** Must complete before any public exposure |
| **M5 — Evaluation & Multilingual Quality Gate** | `EVAL-001`–`EVAL-015` suite, Bangla/Banglish fluent-speaker review, p50/p95 latency & cost baseline, E2E smoke suite | **Not Started** | **Dependency:** Requires approved services & knowledge from M2/M3 |
| **M6 — Production Deployment & Embeddable Widget** | Production Docker/HTTPS, backups/monitoring, embeddable JS widget with site-ID domain allowlist | **Not Started** | **Dependency:** Blocked on M4 & M5 |

### Explicitly Deferred (Post-Launch / Phase 7)
- Multi-agency SaaS tenancy & billing (`FR-025`, `ADR-001`)
- WhatsApp & Email channels (`FR-024`, `ADR-002`)
- Calendar booking & CRM sync (`FR-019`, `FR-020`)
- pgvector semantic RAG (`docs/08-knowledge-base-rag.md` — defer until keyword retrieval proves insufficient)
- LangGraph migration & Ollama local routing (defer unless multi-step branching/privacy evaluation requires it)

---

## 5. Recommended Documentation Reconciliation Changes (Awaiting Approval)

1. **Update `README.md`:** Align project description to multi-division agency, add Live Website URL Audit, and fix the stale "not committed or pushed" section.
2. **Update `milestone.md` & `docs/17-full-functionality-checklist.md`:** Synchronize checkboxes and status across M1–M6 so there is one accurate progress tracker.
3. **Update `docs/19-admin-dashboard-plan.md`:** Align migration numbers (`005`–`009`) and implemented status with actual code.
4. **Update `docs/03-functional-requirements.md`, `docs/11-api-specification.md`, `docs/12-security-privacy.md`:** Document the **Live Website URL Audit** capability, SSRF controls, and recent-chat/handoff UI behavior.
5. **Reconcile `docs/00`, `docs/02`, `ai-instructions/project-context.md`:** Note the approved evolution from website-only (9 services) to 4-division agency capabilities while keeping `docs/decisions/architecture-decisions.md` intact.

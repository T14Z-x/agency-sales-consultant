# AI Agent Consultant Report

**Project:** Agency Sales Consultant — AI Agent & Consultative Sales System
**Repository:** `t14z-x/agency-sales-consultant`
**Baseline:** `feature/website-assistant-integration` (Phase 3 verified through commit `34858ee`; stable checkpoint `v0.4.0` on `main`)
**License:** MIT
**Report Date:** 2026-12-03
**Purpose:** Consolidated report on the AI agent's design, capabilities, architecture, governance, and verification status.

---

## 1. Executive Summary

The **AI Agent Consultant** is the intelligence layer of a full-stack consultative sales system built for a multi-division creative, digital marketing, software, and AI agency. It is deliberately **not** a generic FAQ chatbot. It operates as a structured discovery and qualification agent that:

1. Understands a prospect's business context before recommending anything.
2. Extracts **evidence-backed** customer profile facts from conversation.
3. Evaluates **Fit**, **Intent**, and **Readiness** as three separate signals.
4. Recommends only **human-approved** services across the agency's four divisions.
5. Prepares auditable **human sales handoffs** and never invents commercial commitments.

The agent's defining engineering principle is the strict separation of **deterministic business rules** (Python/PostgreSQL) from **LLM-generated prose**. Routing, qualification thresholds, service eligibility, permissions, spending limits, and concurrency locks are enforced in code — never delegated to prompt text.

---

## 2. Product Scope & Multi-Division Model

The agent supports discovery and cross-division scoping across four divisions:

| Division | Core Focus Areas |
|---|---|
| **Brand & Creative** | Visual identity systems, brand positioning, messaging frameworks, creative assets, UI/UX direction |
| **Digital Growth** | Acquisition strategy, funnel optimization, campaign planning, SEO/content growth, conversion |
| **Technology & Digital Products** | Business websites, e-commerce, custom web apps, SaaS dashboards, CRM/ERP scoping |
| **AI & Automation** | Consultative AI assistants, workflow automation, document/vision processing, reviewed integrations |

### Consultative Interaction Model
- **Understand before recommending:** asks one focused question at a time instead of interrogating with long forms.
- **Multimodal discovery:** accepts design screenshots/wireframes (`PNG`, `JPEG`, `WebP`, ≤ 5 MB) for Gemini vision analysis, and inspects shared URLs via an SSRF-protected live URL auditor.
- **Bilingual by design:** `Auto`, `English`, and `Bangla` (including Banglish) across the full-page chat and the embeddable floating widget.
- **Graceful escalation:** opens a structured callback/handoff flow when a prospect requests a human, asks for custom pricing/retainers, or needs complex technical discovery.

---

## 3. Technology Stack

| Layer | Technology | Role |
|---|---|---|
| **Frontend** | Next.js 15 (`15.5.29`, App Router), React 18, TypeScript, CSS Tokens & Modules | Visitor chat, floating widget, 14-screen Admin Console, security headers & `CSP-Report-Only` |
| **Backend API** | Python 3.12+ (CI on 3.14), FastAPI (`0.133.0`), Starlette (`1.3.1`), SQLAlchemy, Pydantic | REST API, business rules, auth, rate limiting, spending controls, production config & header hardening |
| **Database** | PostgreSQL 16 + 17 versioned SQL migrations (`schema_migrations` ledger) | Relational state, configurable QueuePool pooling, advisory-locked migrations, concurrency fencing, audit logs |
| **AI Provider** | Application-owned `llm_adapter` (Google Gemini + optional Ollama) | Language understanding, multimodal vision, structured fact extraction |
| **Packaging & Ops** | Multi-stage `backend/Dockerfile` (non-root `appuser`), `run_migrations.py`, `run_retention.py` | Read-only production backend container, checksummed migrations, standalone advisory-locked retention CLI |
| **Testing & CI** | Pytest (backend + PG 16), Vitest `4.1.12` + Testing Library, Playwright E2E, GitHub Actions (3 jobs) | Regression, concurrency, security, pooling, retention, and build verification |

### High-Level Agent Architecture

```mermaid
flowchart LR
    Visitor["Visitor Browser\n(Full-Page Chat & Floating Widget)"] -->|HTTPS + HttpOnly Session| API["FastAPI Backend\n(app/main.py)"]
    Admin["Admin / Operator Browser\n(/admin Console)"] -->|HTTPS + RBAC Session| AdminAPI["Admin API\n(app/admin_routes.py)"]

    API --> Guard["Rate Limit & AI Spending Controls\n(rate_limit.py, usage_controls.py)"]
    API --> Intel["Sales Intelligence & URL Audit\n(sales_intelligence.py, url_audit.py)"]
    API --> Prompt["Prompt Manager\n(prompts_manager.py)"]
    API --> LLM["Provider Abstraction\n(llm_adapter.py -> Gemini / Ollama)"]
    API --> Store["Attachment Storage\n(storage.py)"]

    API --> DB[("PostgreSQL\n17 SQL Migrations")]
    AdminAPI --> DB
    AdminAPI --> Retention["Privacy & Retention Engine\n(retention.py)"]
```

---

## 4. The AI Agent — Capabilities & Workflow

### End-to-End Message Turn Pipeline

```mermaid
sequenceDiagram
    participant V as Visitor UI
    participant A as FastAPI Backend
    participant DB as PostgreSQL
    participant G as Gemini Provider

    V->>A: POST /messages (client_message_id, content, optional attachment)
    A->>DB: Acquire turn lease & check idempotency (Migration 017)
    alt Turn already in progress
        A-->>V: HTTP 409 message_in_progress + Retry-After
        V->>A: Automatic bounded retry preserving client_message_id
    end
    A->>DB: Reserve worst-case AI spend & check rate limits / pause flag
    A->>DB: Load approved services, customer-facing knowledge & active prompt
    A->>G: Send bounded context + untrusted URL/image summaries
    G-->>A: Assistant reply + token usage metadata
    A->>DB: Reconcile actual cost, persist reply & extract profile facts
    A-->>V: Assistant reply + updated lead/handoff signals
```

### Core Agent Capabilities
- **Evidence-Backed Customer Intelligence:** extracts structured business facts (business type, goals, budget signals, timeline, tech stack, contact details) linked to exact quote evidence. Operators confirm, correct, or reject facts in the Lead Detail view.
- **Deterministic Service Matching:** matches needs strictly against `approval_status = 'approved'` services, flagging `requires_discovery` when technical scoping is mandatory.
- **Grounded Knowledge Base:** shares only `approved` + `customer_facing` entries with the model; `internal_only` guidelines stay isolated from prompts.
- **Governed Prompt & Tone Manager:** admins manage consultative tone through a five-stage pipeline — **Draft → Validate → Offline/Live Test → Approve → Publish** — with one-click rollback and a non-overridable **Protected Core System Rules** block appended by the backend.
- **Provider Abstraction:** Google Gemini (text + vision) primary, optional Ollama, with timeouts, bounded retries, structured-output validation, and usage telemetry.

### Backend Module Inventory (`backend/app/`)

| Module | Responsibility |
|---|---|
| `main.py` | Visitor API endpoints, message-turn orchestration, lease fencing, attachments, handoff & privacy routes |
| `admin_routes.py` | RBAC-protected Admin/Operator endpoints (analytics, conversations, leads, services, knowledge, handoffs, usage, privacy, prompts, users, audit) |
| `admin_auth.py` | Password hashing, Admin/Operator sessions, forced first-login password change, session revocation |
| `visitor_auth.py` | HttpOnly visitor session cookies, conversation ownership validation, CSRF/origin protections |
| `sales_intelligence.py` | Evidence-backed profile extraction, Fit/Intent/Readiness scoring, deterministic service matching, knowledge retrieval |
| `llm_adapter.py` | Provider abstraction (Gemini text + vision, optional Ollama), timeouts, retries, structured output |
| `prompts_manager.py` | Prompt version lifecycle, validation, offline/live testing, rollback, immutable core guardrails |
| `usage_controls.py` | Pre-call worst-case cost reservation, post-call reconciliation, daily/monthly USD caps, fail-closed pricing, emergency AI pause |
| `rate_limit.py` | Per-IP and per-session throttling with HTTP 429 `Retry-After` |
| `url_audit.py` | SSRF-protected live website inspection (blocks loopback/private/link-local IPs) |
| `retention.py` | Idempotent dry-run & live data retention cleanup + storage deletion retry queue |
| `storage.py` | Image validation, magic-byte/MIME checks, local storage, deletion job processing |
| `models.py` / `schemas.py` | SQLAlchemy ORM models and strict Pydantic validation schemas |
| `database.py` / `config.py` | Validated DB QueuePool settings (`DB_POOL_*`), SQLite-safe engine creation, session lifecycle, isolated transactions, production config validation |
| `run_migrations.py` / `run_retention.py` | Standalone CLIs for ledgered/advisory-locked SQL migrations and dry-run-by-default retention cleanup |

---

## 5. Database & Concurrency Hardening

The PostgreSQL schema is managed through **17 ordered, versioned SQL migrations** (`backend/migrations/001`–`017`) applied via `backend/run_migrations.py` — no `create_all` in production.

| Migration | Purpose |
|---|---|
| `001`–`004` | Core `conversations`, `messages`, deterministic `sequence_no`, `preferred_language`, `message_attachments` |
| `005` | `admin_users`, `admin_sessions`, immutable `audit_logs` |
| `006` & `008` | Multi-division `service_catalog` with capabilities, exclusions, approval status, versioning |
| `007` & `009` | `leads`, `lead_facts` (evidence quotes), `lead_notes`, `knowledge_docs`, `handoff_requests` |
| `010` | `visitor_sessions` (HttpOnly ownership & expiry) |
| `011` | `rate_limit_events`, `ai_usage_logs`, `ai_usage_settings` (caps, pricing, emergency pause) |
| `012` & `013` | `privacy_requests`, AI consent tracking, `storage_deletion_jobs` retry queue |
| `014` & `015` | `prompt_versions` + unique partial index enforcing one `published` prompt per style |
| `016` | `must_change_password` flag for forced first-login rotation |
| `017` | Message-turn processing state, lease expiration, and fencing tokens for concurrency safety |

### Operational Reliability & Concurrency Hardening
- **Migration Ledger & Advisory Locking (`backend/run_migrations.py`):** Tracks applied migrations in `schema_migrations` with SHA-256 checksums, verifies previously applied checksums before running pending migrations, executes each migration + ledger insert atomically inside a transaction, serializes runners with a PostgreSQL session-level advisory lock, supports read-only `--dry-run`, and safely adopts complete pre-ledger databases via verified `--baseline-existing` (refusing incomplete or ambiguous schemas). Migrations never run automatically during FastAPI startup.
- **Configurable Database Pooling (`backend/app/config.py`, `backend/app/database.py`):** Exposes validated `DB_POOL_SIZE` (default `5`), `DB_MAX_OVERFLOW` (default `10`), `DB_POOL_TIMEOUT_SECONDS` (default `30`), `DB_POOL_RECYCLE_SECONDS` (default `1800`), and `DB_POOL_PRE_PING` (default `true`) for PostgreSQL `QueuePool` engines (sized per worker) while omitting incompatible pool kwargs on SQLite.
- **Standalone Retention CLI (`backend/run_retention.py`):** Reuses `app.retention.run_retention_cleanup()` without duplicating logic, defaults to `--dry-run` (requiring explicit `--execute` for deletions), holds a PostgreSQL session-level advisory lock on a dedicated pinned physical `Connection` across cleanup and audit commits, logs `action="retention.run.cli"` with `actor_user_id=None`, and avoids leaking secrets or personal data.
- **Turn Fencing & Lease Reclamation:** prevents duplicate provider calls and race conditions on double-clicks/concurrent tabs sharing a `client_message_id`. Active turns hold a time-bounded lease (renewed during long calls); stale leases from crashed workers are safely reclaimed.
- **Isolated Transactions & Lead Serialization:** separates short DB transactions from external LLM network I/O and serializes concurrent lead upserts to eliminate deadlocks and duplicate rows.
- **Graceful Client Retry:** `useVisitorChat` handles HTTP `409 message_in_progress` by honoring `Retry-After`, preserving `client_message_id`, deduplicating replayed replies, and bounding retries.

---

## 6. Security, Privacy & Cost Governance

| Control Area | Implementation |
|---|---|
| **Admin Auth & RBAC** | Role-based access (`admin` vs `operator`), salted password hashing, forced password change on temporary credentials, self-demotion/self-deactivation protection, session revocation, full audit logging. |
| **Visitor Privacy & Consent** | Explicit AI disclosure banner & privacy modal (EN/BN), withdrawable/re-enableable AI processing consent, JSON conversation export, visitor deletion requests, idempotent admin retention cleanup (Dry Run + Execute) with retryable file deletion jobs. |
| **AI Spending Protection** | Pre-call worst-case cost reservation, post-call token reconciliation, daily & monthly USD caps, fail-closed `503` if token pricing is unconfigured, one-click **Emergency Pause AI** kill switch. |
| **SSRF & Input Hardening** | URL audit blocks private/loopback/link-local ranges and non-HTTP schemes; uploads restricted to validated PNG/JPEG/WebP under 5 MB; all model outputs and API inputs schema-validated. |
| **Production & Transport Hardening** | Backend enforces strict production config validation at startup (`lifespan`), security response headers, CORS allowlist hardening, trusted proxy IP validation, and split production/dev requirements (`backend/requirements.txt` vs `requirements-dev.txt`). Frontend (`next.config.mjs`) serves hardened security headers and `CSP-Report-Only`. |
| **Backend Container Security** | Multi-stage `backend/Dockerfile` (`python:3.12-slim`, repo-root context with strict allowlist `.dockerignore`) runs as non-root `appuser` (UID/GID `10001`), mounts `/opt/venv`, `/app/backend`, and `/app/prompts` root-owned read-only, leaves only `/app/uploads` writable (`0750`), and configures a `/ready` health check. |
| **Public-Release Audit** | Full audit of tracked files and commits confirmed **zero secrets, API keys, tokens, private keys, customer uploads, or machine-specific local paths** in code or documentation (local paths removed in `ede103d`). `.env*`, `uploads/`, `.agents/`, and `*.tsbuildinfo` are excluded via `.gitignore`. |

---

## 7. UI/UX & Interface Architecture

A four-phase redesign unified the frontend into a cohesive editorial B2B SaaS product, eliminating generic AI-dashboard styling and purple/neon gradients.

### Shared Semantic Design System (`frontend/app/tokens.css` & `frontend/components/ui/`)
- **Light Theme:** Warm Alabaster canvas (`#F6F7F5`), white surfaces, Architectural Slate ink (`#111827`), hairline borders (`#E4E7E3`), Deep Spruce primary (`#0F5D4E`).
- **Dark Theme:** Carbon Slate surfaces (`#0E1116` / `#161B24`), Crisp Spruce accent, verified WCAG AA contrast.
- **Human-Handoff Accent:** Warm Terracotta (`#B8531E`) reserved exclusively for human-escalation CTAs.
- **Typography:** `Plus Jakarta Sans` (display), `Inter` (UI/body), `Noto Sans Bengali` (Bangla), `JetBrains Mono` (IDs/timestamps).
- **Shared Primitives (6):** `Button`, `Badge`, `AlertBanner`, `PageHeader`, `EmptyState`, accessible `ConfirmDialog` (replacing 100% of native `window.confirm()` in Admin).

### Application Surfaces
- **Admin & Operator Console (14 screens):** `/admin/login`, `/admin` (Overview KPIs & charts), `/admin/conversations` & `[id]`, `/admin/leads` & `[id]`, `/admin/handoffs`, `/admin/services`, `/admin/knowledge`, `/admin/usage`, `/admin/privacy`, `/admin/audit`, `/admin/prompts`, `/admin/users`.
- **Visitor Experience:** Full-page chat (`/`) with 4-division starter cards, image dropzone, bilingual privacy modal, Markdown rendering, Terracotta handoff card, and a `44×44px` mobile-friendly composer.
- **Embeddable Floating Widget:** Deep Spruce pill launcher, `412×640px` desktop panel, full-viewport `100dvh` mobile sheet adapting to virtual keyboards and safe-area insets, sharing `useVisitorChat`, `MessageList`, `HandoffCard`, and `ChatComposer`.

---

## 8. Testing & Verification

| Verification Layer | Scope | Latest Verified Result |
|---|---|---|
| **Backend Unit Suite (Pytest / SQLite)** | Offline-mocked deterministic suites covering API, RBAC, visitor auth, sales intelligence, LLM adapter, URL audit, rate limits/usage, privacy/retention, prompts, eval scenarios, migrations, DB pooling, and retention CLI | **210 passed, 0 failed, 9 skipped** (the 9 skipped tests are PostgreSQL 16 integration tests when `TEST_POSTGRES_URL` is unset) |
| **PostgreSQL 16 Integration Suite** | Dedicated run (`backend/tests/test_postgres_concurrency.py`) against isolated PostgreSQL 16 test DB (`127.0.0.1:5433/ai_sales_test`) covering message fencing, spending caps, rate limits, migration advisory locking/rollback/baseline, and retention advisory-lock contention/release | **9 / 9 passed, 0 failed, 0 skipped** |
| **Frontend Unit (Vitest `4.1.12`)** | 26 files covering `useVisitorChat`, Visitor Chat & Widget components, 6 shared UI primitives, Admin routes & auth (`vitest.config.mts`) | **26 / 26 files — 146 / 146 tests passed** |
| **Frontend Build** | `npm --prefix frontend run build` (Next.js `15.5.29`, ESLint, type validity, static generation) | **Passed (exit 0)** — 19 / 19 routes built |
| **Static & Diff Hygiene** | `git diff --check`, TypeScript `tsc --noEmit` | Clean; 0 TypeScript errors in application code |
| **CI Pipeline** | `.github/workflows/ci.yml` on `main` pushes & PRs | 3 jobs: `Backend tests`, `Backend PostgreSQL 16 concurrency tests`, `Frontend unit tests and build` |

---

## 9. Implementation Status, Limitations & Roadmap

### Completed & Verified
- Full-stack consultative visitor chat and embeddable floating widget (EN/BN, multimodal image understanding, SSRF-safe URL audit, human handoff, privacy/consent controls).
- Complete 14-screen RBAC Admin & Operator Console with shared semantic design system, accessible `ConfirmDialog`, prompt lifecycle manager, AI spending protection, and audit logging.
- Phase 3 security & dependency upgrades (FastAPI `0.133.0`, Starlette `1.3.1`, `python-multipart==0.0.34`, Next.js `15.5.29`, Vitest `4.1.12`, production config/header/CORS/proxy hardening).
- Phase 3B-1 backend production containerization (`backend/Dockerfile` with non-root `appuser`, read-only code/venv, `/ready` health check, and repo-root `.dockerignore`).
- Phase 3C operational reliability: migration ledger/checksums/advisory locking (`backend/run_migrations.py`), configurable SQLAlchemy `QueuePool` (`DB_POOL_*`), standalone advisory-locked retention CLI (`backend/run_retention.py`), and PostgreSQL 16 integration verification (`9/9` passed).

### Known Limitations & Planned Follow-Up
1. **Hosting & Website Integration:** Hosting provider, reverse-proxy TLS, cross-origin widget embedding on the live agency domain, and production scheduler wiring for `run_retention.py` remain to be finalized once hosting is selected.
2. **Legacy Test Mock Typing:** four pre-existing Admin unit test files contain 22 non-blocking strict-TS mock typing errors under standalone `tsc --noEmit` (Next.js build and all 146 Vitest tests pass).
3. **Future Commercial Enhancements:** quote approval workflows, CRM webhooks, semantic `pgvector` retrieval at scale, and additional channels (WhatsApp/email) remain deferred to post-MVP phases.

### Milestone Status Summary

| Milestone | Name | Status |
|---|---|---|
| **M1** | Foundation & Bilingual Multimodal Chat | **Verified** (local prototype) |
| **M2** | Multi-Division Sales Intelligence | **Partial** |
| **M3** | Knowledge, Handoffs & Admin Operations | **Partial** |
| **M4** | Security, Privacy & Pre-Launch Hardening | **Partial** |
| **M5** | Evaluation & Multilingual Quality Gate | **Not Started** |
| **M6** | Production Deployment & Embeddable Widget | **Blocked** (on M4/M5) |

---

## 10. Quick-Start & Operations Reference

> **Pre-deploy database rule:** Migrations never run automatically during FastAPI startup. Always back up and verify the target database schema, then apply pending migrations (including `014`–`017` on existing databases) **before** deploying the new backend release.

```bash
# 1. Start local PostgreSQL and inspect / apply migrations safely
docker compose up -d postgres
python backend/run_migrations.py --dry-run
python backend/run_migrations.py

# For an existing complete pre-ledger database (001-017 present, no schema_migrations table):
# --baseline-existing verifies all 17 schema signatures and refuses partial/ambiguous schemas.
python backend/run_migrations.py --baseline-existing --dry-run
python backend/run_migrations.py --baseline-existing

# 2. Configure environment (copy .env.example -> .env and set local LLM_API_KEY)
cp .env.example .env

# 3. Bootstrap an Admin account (prompts securely for password)
cd backend && python create_admin.py --email admin@agency.local --name "Agency Admin" --role admin

# 4. Run Backend (http://localhost:8000) and Frontend (http://localhost:3000)
uvicorn app.main:app --app-dir backend --reload --host 0.0.0.0 --port 8000
npm --prefix frontend run dev

# 5. Build the production backend container image from the repository root
docker build -f backend/Dockerfile -t ai-sales-backend:local .

# 6. Run scheduled retention cleanup (defaults to --dry-run; requires explicit --execute to delete)
python backend/run_retention.py
python backend/run_retention.py --execute --batch-size 100
```

---

## 11. Architectural Decisions (Preserved ADRs)

- **ADR-001:** Agency first; SaaS deferred.
- **ADR-002:** Website chat first; WhatsApp/email later.
- **ADR-003:** Human approval required for commercial commitments.
- **ADR-005:** Hosted-first hybrid inference; local models optional.
- **ADR-007:** Google Gemini as primary provider adapter.
- **ADR-008:** Local image storage with visual summary extraction.

---

*Prepared from verified repository state on `feature/website-assistant-integration`. This report summarizes design intent and current implementation status; the presence of a component does not certify production readiness.*
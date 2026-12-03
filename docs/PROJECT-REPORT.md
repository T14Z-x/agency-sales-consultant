# Agency Sales Consultant — Comprehensive Project Report

**Repository:** `t14z-x/agency-sales-consultant`  
**Branch / Release Baseline:** `feature/website-assistant-integration` (Phase 3 verified through commit `34858ee`; stable checkpoint tag `v0.4.0` on `main`)
**License:** MIT License  
**Document Purpose:** Complete product, architectural, security, UI/UX, and verification report (formatted for direct PDF export)

---

## 1. Executive Summary

**Agency Sales Consultant** is a full-stack, AI-powered consultative sales system built for a multi-division creative, digital marketing, software, and AI agency. Unlike a generic FAQ widget or unconstrained chatbot, the system operates as a structured discovery and qualification platform: it understands a prospect's business context, extracts evidence-backed profile facts, evaluates fit, intent, and readiness, recommends only **human-approved** services across the agency's four divisions, and prepares auditable human sales handoffs.

### Core Engineering Principles
- **Deterministic business rules separated from LLM prose:** Routing, qualification thresholds, service eligibility, permissions, spending limits, and concurrency locks are enforced in deterministic Python/PostgreSQL code—never delegated to prompt text.
- **Zero invented commercial commitments:** The AI cannot invent prices, discounts, delivery timelines, guarantees, or contract terms. Commercial scope and recommendations derive exclusively from approved structured records.
- **Human-in-the-loop governance:** Services, customer-facing knowledge documents, prompt versions, privacy deletion requests, and human handoffs are governed through explicit admin workflows with full audit logging.
- **Enterprise-grade operational safety:** PostgreSQL message-turn fencing and lease reclamation, fail-closed AI spending protection, SSRF-hardened live website auditing, HttpOnly session security, and bilingual (English & Bangla) accessibility across desktop and mobile.

---

## 2. Product Scope & Multi-Division Agency Model

The consultant supports discovery and cross-division scoping across four agency divisions:

| Division | Core Focus Areas |
|---|---|
| **Brand & Creative** | Visual identity systems, brand positioning, messaging frameworks, creative assets, and UI/UX design direction |
| **Digital Growth** | Acquisition strategy, funnel optimization, campaign planning, SEO/content growth, and conversion improvements |
| **Technology & Digital Products** | Business websites, e-commerce platforms, custom web applications, SaaS dashboards, and CRM/ERP scoping |
| **AI & Automation** | Consultative AI assistants, internal workflow automation, document/vision processing, and human-reviewed integrations |

### Consultative Interaction Model
1. **Understand before recommending:** Asks one focused question at a time rather than interrogating the prospect with long forms.
2. **Multimodal & context-aware discovery:** Accepts prospect-shared design screenshots/wireframes (`PNG`, `JPEG`, `WebP`, up to 5 MB) for Gemini vision analysis and inspects shared website URLs through an SSRF-protected live URL auditor.
3. **Bilingual by design:** Supports `Auto`, `English`, and `Bangla` (including Banglish) seamlessly across both the full-page visitor chat and the embeddable floating widget.
4. **Graceful human escalation:** Automatically or manually opens a structured callback/handoff flow whenever a prospect requests a human, asks for custom pricing/retainers, or requires complex technical discovery.

---

## 3. System Architecture & Technology Stack

### Technology Baseline

| Layer | Technology | Role |
|---|---|---|
| **Frontend** | Next.js 15 (`15.5.29`, App Router), React 18, TypeScript, CSS Tokens & Modules | Visitor chat, floating embeddable widget, 14-screen Admin & Operator Console, security headers & `CSP-Report-Only` |
| **Backend API** | Python 3.12+ (CI on 3.14), FastAPI (`0.133.0`), Starlette (`1.3.1`), SQLAlchemy, Pydantic | REST API, business rules, auth, rate limiting, spending controls, production config/header/CORS/proxy hardening |
| **Database** | PostgreSQL 16 + 17 versioned SQL migrations (`schema_migrations` ledger) | Relational state, configurable QueuePool pooling, advisory-locked migrations, concurrency fencing, audit logs |
| **AI Provider** | Application-owned `llm_adapter` (Google Gemini Developer API + optional local Ollama) | Language understanding, multimodal image analysis, and structured fact extraction |
| **Packaging & Ops** | Multi-stage `backend/Dockerfile` (non-root `appuser`), `run_migrations.py`, `run_retention.py` | Read-only production backend container, checksummed migrations, standalone advisory-locked retention CLI |
| **Testing & CI** | Pytest (unit + PG 16 suites), Vitest `4.1.12` + Testing Library, Playwright E2E, GitHub Actions (3 jobs) | Automated regression, concurrency, security, pooling, retention, and production build verification |

### High-Level Architecture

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

### Backend Module Inventory (`backend/app/` — 17 Modules)

| Module | Responsibility |
|---|---|
| `main.py` | Visitor API endpoints, message-turn orchestration, lease fencing, attachment upload/serving, handoff & privacy routes |
| `admin_routes.py` | RBAC-protected Admin/Operator endpoints for analytics, conversations, leads, services, knowledge, handoffs, usage, privacy, prompts, users, and audit logs |
| `admin_auth.py` | Password hashing, Admin/Operator session tokens, mandatory first-login password change enforcement, session revocation |
| `visitor_auth.py` | HttpOnly visitor session cookies, conversation ownership validation, CSRF/origin protections |
| `sales_intelligence.py` | Evidence-backed customer profile extraction, Fit/Intent/Readiness scoring, deterministic service matching, knowledge retrieval |
| `llm_adapter.py` | Provider abstraction for Google Gemini (text + vision) and optional Ollama, timeouts, retries, structured output handling |
| `prompts_manager.py` | Prompt version lifecycle (`draft` → `approved` → `published` / `archived`), validation, offline/live testing, rollback, immutable core guardrails |
| `usage_controls.py` | Pre-call worst-case cost reservation, post-call reconciliation, daily/monthly USD caps, fail-closed pricing enforcement, emergency AI pause |
| `rate_limit.py` | Per-IP and per-session request throttling with HTTP 429 `Retry-After` responses |
| `url_audit.py` | SSRF-protected live website inspection (blocks loopback/private/link-local IPs, extracts UX/SEO/CTA/platform signals as untrusted context) |
| `retention.py` | Idempotent dry-run & live data retention cleanup (orphan uploads, expired sessions, inactive conversations) and storage deletion retry queue |
| `storage.py` | Safe image validation, magic-byte/MIME checks, local storage management, and deletion job processing |
| `models.py` / `schemas.py` | SQLAlchemy ORM models and strict Pydantic request/response validation schemas |
| `database.py` / `config.py` | Validated DB QueuePool settings (`DB_POOL_*`), SQLite-safe engine creation, session lifecycle, isolated transaction helpers, and production config validation |
| `run_migrations.py` / `run_retention.py` | Standalone operational CLIs for ledgered/advisory-locked SQL migrations and dry-run-by-default retention cleanup |

---

## 4. AI Sales Intelligence & Conversational Workflow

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

### Key AI & Governance Capabilities
- **Evidence-Backed Customer Intelligence:** Extracts structured business facts (business type, goals, budget signals, timeline, tech stack, contact details) linked to exact quote evidence from visitor messages. Operators can confirm, correct, or reject facts in the Lead Detail view.
- **Deterministic Service Matching:** Matches prospect needs strictly against `approval_status = 'approved'` services in the Service Catalogue, flagging `requires_discovery` when technical scoping is mandatory.
- **Grounded Knowledge Base:** Shares only `approved` and `customer_facing` entries with the model; `internal_only` guidelines remain strictly isolated from AI prompts.
- **Governed Prompt & Tone Manager:** Admins manage consultative tone and language instructions (`auto`, `en`, `bn`) through a strict five-stage pipeline: **Draft → Validate → Offline/Live Test → Approve → Publish**, with one-click rollback to previously published verified versions and a non-overridable **Protected Core System Rules** block appended by the backend.

---

## 5. Database Design & Concurrency Hardening

The PostgreSQL schema is managed through **17 ordered, versioned SQL migrations** (`backend/migrations/001`–`017`) applied via `backend/run_migrations.py` (no `create_all` in production):

| Migration | Purpose |
|---|---|
| `001`–`004` | Core `conversations`, `messages`, deterministic `sequence_no`, `preferred_language`, and `message_attachments` |
| `005` | `admin_users`, `admin_sessions`, and immutable `audit_logs` |
| `006` & `008` | Multi-division `service_catalog` with capabilities, exclusions, approval status, and versioning |
| `007` & `009` | `leads`, `lead_facts` (with evidence quotes), `lead_notes`, `knowledge_docs`, and `handoff_requests` |
| `010` | `visitor_sessions` (HttpOnly visitor ownership and session expiry) |
| `011` | `rate_limit_events`, `ai_usage_logs`, and `ai_usage_settings` (caps, pricing, emergency pause) |
| `012` & `013` | `privacy_requests`, AI consent tracking, and `storage_deletion_jobs` retry queue |
| `014` & `015` | `prompt_versions` and unique partial index enforcing at most one `published` prompt at a time |
| `016` | `must_change_password` flag on `admin_users` for forced first-login password rotation |
| `017` | Message-turn processing state, lease expiration, and fencing tokens for PostgreSQL concurrency safety |

### Operational Reliability & PostgreSQL Concurrency Hardening
- **Migration Ledger, Checksums & Advisory Locking (`backend/run_migrations.py`):** Records applied migrations and SHA-256 checksums in `schema_migrations`, verifies previously applied checksums before running pending migrations, executes each migration + ledger insert atomically inside its own transaction, serializes concurrent runners with a PostgreSQL session-level advisory lock, supports read-only `--dry-run`, and safely adopts complete pre-ledger databases via verified `--baseline-existing` (refusing incomplete or ambiguous schemas). Migrations never run automatically during FastAPI startup.
- **Configurable Database Connection Pooling (`backend/app/config.py`, `backend/app/database.py`):** Exposes validated `DB_POOL_SIZE` (default `5`), `DB_MAX_OVERFLOW` (default `10`), `DB_POOL_TIMEOUT_SECONDS` (default `30`), `DB_POOL_RECYCLE_SECONDS` (default `1800`), and `DB_POOL_PRE_PING` (default `true`) for PostgreSQL `QueuePool` engines (sized per worker) while omitting incompatible pool kwargs on SQLite.
- **Standalone Retention Cleanup CLI (`backend/run_retention.py`):** Reuses `app.retention.run_retention_cleanup()` directly without duplicating deletion logic, defaults to `--dry-run` (requiring explicit `--execute` to delete), holds a PostgreSQL session-level advisory lock on a dedicated pinned physical `Connection` across cleanup and audit commits, writes `action="retention.run.cli"` with `actor_user_id=None`, and never emits secrets or personal data.
- **Turn Fencing & Lease Reclamation:** Prevents duplicate AI provider calls and race conditions when double-clicks or concurrent tabs submit the same `client_message_id`. Active turns hold a time-bounded lease (renewed during long provider calls); stale leases from crashed workers are safely reclaimed.
- **Isolated Transactions & Lead Serialization:** Separates short database transactions from external LLM network I/O and serializes concurrent lead upserts to eliminate deadlocks and duplicate lead rows.
- **Graceful Client Retry:** `useVisitorChat` handles HTTP `409 message_in_progress` by honoring `Retry-After`, preserving `client_message_id`, displaying calm waiting copy, deduplicating replayed replies, and bounding retries cleanly.

---

## 6. Security, Privacy & Cost Governance

| Control Area | Implementation |
|---|---|
| **Admin Authentication & RBAC** | Role-based access (`admin` vs. `operator`), salted password hashing, forced password change on temporary credentials, self-demotion/self-deactivation protection, session revocation, and full audit logging of logins and sensitive mutations. |
| **Visitor Privacy & Consent** | Explicit AI disclosure banner & privacy modal (EN/BN), withdrawable/re-enableable AI processing consent, JSON conversation export, visitor deletion requests, and idempotent admin retention cleanup (Dry Run + Execute) with retryable file deletion jobs. |
| **AI Spending Protection** | Pre-call worst-case cost reservation, post-call token reconciliation, daily & monthly USD caps, fail-closed `503` behavior if token pricing is unconfigured, and a one-click **Emergency Pause AI** kill switch. |
| **SSRF & Input Hardening** | Live URL audit blocks private/loopback/link-local IP ranges and non-HTTP schemes; uploaded images are restricted to validated PNG/JPEG/WebP under 5 MB; all model outputs and API inputs are schema-validated. |
| **Production & Transport Hardening** | Backend enforces strict production config validation at startup (`lifespan`), security response headers, CORS allowlist hardening, trusted proxy IP validation, and split production/dev requirements (`backend/requirements.txt` vs. `requirements-dev.txt`). Frontend (`next.config.mjs`) serves hardened security headers and `CSP-Report-Only`. |
| **Backend Container Security** | Multi-stage `backend/Dockerfile` (`python:3.12-slim`, repo-root context with strict allowlist `.dockerignore`) runs as non-root `appuser` (UID/GID `10001`), mounts `/opt/venv`, `/app/backend`, and `/app/prompts` root-owned read-only, leaves only `/app/uploads` writable (`0750`), and configures a `/ready` health check. |
| **Public-Release Security Audit** | Full audit of tracked files and commits confirmed **zero secrets, API keys, tokens, private keys, customer uploads, or machine-specific local paths** in code or documentation (local paths removed in `ede103d`). `.env*`, `uploads/`, `.agents/`, and `*.tsbuildinfo` are excluded via `.gitignore`. |

---

## 7. UI/UX Design System & Interface Architecture

A four-phase UI/UX redesign unified the entire frontend into a cohesive, editorial B2B SaaS product inspired by modern enterprise tools—eliminating generic AI-dashboard styling and purple/neon gradients.

### Shared Semantic Design System (`frontend/app/tokens.css` & `frontend/components/ui/`)
- **Light Theme:** Warm Alabaster canvas (`#F6F7F5`), crisp white surfaces (`#FFFFFF`), Architectural Slate ink (`#111827`), soft hairline borders (`#E4E7E3`), Deep Spruce primary brand (`#0F5D4E`).
- **Dark Theme:** Carbon Slate surfaces (`#0E1116` / `#161B24`), Crisp Spruce accent, verified WCAG AA text/border contrast, and unified brand identity across both themes.
- **Selective Human-Handoff Accent:** Warm Terracotta (`#B8531E`) reserved exclusively for human-escalation CTAs (`Talk to our team`, `HandoffCard` submission) so human follow-up stands out cleanly without competing with the Deep Spruce AI identity.
- **Typography:** `Plus Jakarta Sans` (display headings), `Inter` (UI/body), `Noto Sans Bengali` (Bangla support with `1.72` line-height tuning), and `JetBrains Mono` (IDs, timestamps, prompts, tabular numerals).
- **Shared Reusable Primitives (`6` components):** `Button`, `Badge`, `AlertBanner`, `PageHeader`, `EmptyState`, and an accessible `ConfirmDialog` (with `role="dialog"`, `aria-modal`, `Escape`/backdrop dismiss, focus restoration, and consequence callouts—replacing **100%** of native `window.confirm()` calls across the Admin console).

### Application Surfaces

#### A. Admin & Operator Console (`14` Screens)
- **Navigation Shell:** Collapsible mobile drawer (`<= 820px`), sticky frosted topbar, Light/Dark theme switch, and 3 logical sidebar groups (*Sales Operations*, *Catalog & AI*, *Governance*) respecting Operator vs. Admin visibility.
- **Screens:** `/admin/login` (focused editorial auth card), `/admin` (Overview KPIs, semantic Language Mix donut & 14-day activity bar charts, recent conversations), `/admin/conversations` & `[id]` (search/filter, transcript viewer, keyboard-accessible image lightbox), `/admin/leads` & `[id]` (Fit/Intent/Readiness badges, contact/stage editor, evidence-backed fact verification, internal notes), `/admin/handoffs` (highlighted open queue & resolution notes), `/admin/services`, `/admin/knowledge`, `/admin/usage` (spend gauges, provider breakdown, emergency pause, pricing form), `/admin/privacy` (retention dry-run/execute + deletion queue), `/admin/audit` (searchable audit trail), `/admin/prompts` (full versioned editor, validation, preview, rollback), and `/admin/users` (account provisioning, role editing, password reset, session revocation).

#### B. Visitor-Facing Experience
- **Full-Page Chat (`/`):** Editorial welcome screen with assistant identity badge, 4-division starter cards, compact image dropzone, bilingual privacy modal (`Escape`-dismissible), structured Markdown rendering (including `##`/`###` headings, lists, and code spans), Terracotta human handoff card with explicit accessible `<label>`s in EN/BN, and a `44×44px` mobile-friendly composer.
- **Embeddable Floating Widget (`FloatingChatWidget` & `/widget-preview`):** Deep Spruce pill launcher, `412×640px` floating panel on desktop, full-viewport `100dvh` sheet on mobile (`<= 640px`) that adapts cleanly to mobile virtual keyboards and safe-area insets (`env(safe-area-inset-*)`), sharing `useVisitorChat`, `MessageList`, `HandoffCard`, and `ChatComposer`.

---

## 8. Testing, Quality Assurance & Verification

| Verification Layer | Scope | Latest Verified Result |
|---|---|---|
| **Backend Unit Suite (Pytest / SQLite)** | Offline-mocked deterministic suites covering API, RBAC, visitor auth, sales intelligence, LLM adapter, URL audit, rate limits/usage, privacy/retention, prompts, eval scenarios, migrations, DB pooling, and retention CLI | **210 passed, 0 failed, 9 skipped** (the 9 skipped tests are PostgreSQL 16 integration tests when `TEST_POSTGRES_URL` is unset) |
| **PostgreSQL 16 Integration Suite** | Dedicated run (`backend/tests/test_postgres_concurrency.py`) against isolated PostgreSQL 16 test DB (`127.0.0.1:5433/ai_sales_test`) covering message fencing, spending caps, rate limits, migration advisory locking/rollback/baseline, and retention advisory-lock contention/release | **9 / 9 passed, 0 failed, 0 skipped** |
| **Frontend Unit Tests (Vitest `4.1.12`)** | 26 test files covering `useVisitorChat`, all Visitor Chat & Floating Widget components, all 6 shared UI primitives, and all Admin routes & auth flows (`vitest.config.mts`) | **26 / 26 files passed — 146 / 146 tests passed** (`0` failed, `0` skipped) |
| **Frontend Production Build** | `npm --prefix frontend run build` (Next.js `15.5.29` compile, ESLint, type validity, static generation) | **Passed (`exit code 0`)** — **19 / 19** routes built cleanly |
| **Static & Diff Hygiene** | `git diff --check`, TypeScript `tsc --noEmit` | `git diff --check` clean; **0** TypeScript errors in application code |
| **CI Pipeline** | `.github/workflows/ci.yml` on `main` pushes & PRs | 3 jobs: `Backend tests`, `Backend PostgreSQL 16 concurrency tests`, `Frontend unit tests and build` |

---

## 9. Implementation Status, Known Limitations & Next Roadmap

### Completed & Verified
- Full-stack consultative visitor chat and embeddable floating widget (EN/BN, multimodal image understanding, SSRF-safe URL audit, human handoff, privacy/consent controls).
- Complete 14-screen RBAC Admin & Operator Console with shared semantic design system, accessible `ConfirmDialog`, prompt lifecycle manager, AI spending protection, and audit logging.
- Phase 3 security & dependency upgrades (FastAPI `0.133.0`, Starlette `1.3.1`, `python-multipart==0.0.34`, Next.js `15.5.29`, Vitest `4.1.12`, production config/header/CORS/proxy hardening).
- Phase 3B-1 production backend containerization (`backend/Dockerfile` with non-root `appuser`, read-only code/venv, `/ready` health check, and strict repo-root `.dockerignore`).
- Phase 3C operational reliability: migration ledger/checksums/advisory locking (`backend/run_migrations.py`), configurable SQLAlchemy `QueuePool` (`DB_POOL_*`), standalone advisory-locked retention CLI (`backend/run_retention.py`), and PostgreSQL 16 integration verification (`9/9` passed).

### Known Limitations & Planned Follow-Up
1. **Hosting & Website Integration:** Hosting provider, reverse-proxy TLS, cross-origin widget embedding on the live agency domain, and production scheduler wiring for `run_retention.py` remain to be finalized once hosting is selected.
2. **Legacy Test Mock Typing:** Four pre-existing Admin unit test files (`admin-handoffs.test.tsx`, `admin-privacy.test.tsx`, `admin-prompts.test.tsx`, `admin-users.test.tsx`) contain 22 non-blocking strict-TS mock typing errors under standalone `tsc --noEmit` (Next.js production build and all 146 Vitest unit tests pass).
3. **Future Commercial Enhancements:** Quote approval workflows, CRM webhooks, semantic `pgvector` retrieval at scale, and additional channels (WhatsApp/email) remain intentionally deferred to post-MVP phases.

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

*Prepared from verified repository state on `feature/website-assistant-integration` (Phase 3 verified through commit `34858ee`).*

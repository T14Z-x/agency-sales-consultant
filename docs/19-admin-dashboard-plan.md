# 19 — Admin & Operator Dashboard Implementation Plan

**Status:** Phases A, C, D, and partial E (handoffs + overview analytics) are implemented; Phase B (live prompt editor) and remaining Phase E (`proposal_drafts`, `/admin/users`) remain planned.<br>
**Related requirements:** `FR-017`, `FR-018`, `FR-023`, `ADR-001`, `ADR-003`, `docs/11-api-specification.md`, `docs/12-security-privacy.md`, `docs/17-full-functionality-checklist.md`<br>
**Scope boundary:** Single-agency admin/operator workspace inside the existing Next.js + FastAPI + PostgreSQL stack. Multi-agency SaaS tenant administration remains out of scope (`ADR-001`).

---

## 1. Confirmed Architecture Decisions

| Decision | Choice | Why |
|---|---|---|
| **Frontend location** | Inside existing Next.js app under `/admin` (`frontend/app/admin/`) | Zero extra deployment, reuses the light/dark theme tokens and API helpers. |
| **Authentication** | Email + password in PostgreSQL (`argon2` password hashes + opaque `HttpOnly` session cookies), bootstrapped via CLI script | Zero external auth service or paid dependency; simple, auditable, works offline locally. |
| **Roles (RBAC)** | 2 roles: `admin` and `operator` | Separates daily sales operations from commercial approvals, knowledge publishing, and prompt/user configuration (`docs/12-security-privacy.md`). |
| **Infrastructure** | PostgreSQL + existing local `uploads/` and `prompts/` | No Redis, message broker, or separate admin backend required for MVP. |
| **New Python dependency** | `argon2-cffi` (for secure password hashing) | Industry-standard memory-hard password hashing; single lightweight package. |

---

## 2. Role & Permission Matrix

| Capability | `operator` (Sales) | `admin` (Agency Owner / Lead) |
|---|:---:|:---:|
| View & search conversations, uploaded images & visual summaries | ✅ | ✅ |
| Delete a conversation (privacy/deletion request + image files) | ❌ | ✅ |
| View & edit leads, confirm/correct AI-extracted profile facts, add notes | ✅ | ✅ |
| View & manage human handoff requests (assign, resolve, add notes) | ✅ | ✅ |
| Draft / view proposal briefs | ✅ | ✅ |
| **Manage Gemini API credentials and approved models** | ❌ | ✅ |
| **Approve commercial quotes / binding scope (`ADR-003`)** | ❌ | ✅ |
| View Service Catalogue & Knowledge Base | ✅ | ✅ |
| Create, edit, approve, or archive Services & Knowledge Docs | ❌ | ✅ |
| View, edit, or switch active Prompt/Tone (`prompts/*.md`) | ❌ | ✅ |
| View Analytics & Audit Logs | Read-only (own/lead metrics) | Full access |
| Manage Admin/Operator user accounts & roles | ❌ | ✅ |

---

## 3. Database Schema & Migrations

All schema changes use numbered, idempotent SQL migrations in `backend/migrations/` (never `create_all` in production). Existing migrations `005`–`009` are the source of truth; do not renumber them.

### Implemented Migrations (`005`–`009`)
- **`005_create_admin_auth_and_audit.sql` (Implemented — Phase A):** `admin_users`, `admin_sessions`, `audit_logs`.
- **`006_create_service_catalog.sql` (Implemented — Phase C):** `service_catalog` (seeded with 9 initial draft services).
- **`007_create_leads_and_profiles.sql` (Implemented — Phase D):** `leads`, `profile_facts`, `lead_notes`.
- **`008_expand_service_catalog_divisions.sql` (Implemented — Phase C / Multi-Division):** adds `division`, `deliverables_json`, `engagement_models_json`, `requires_discovery` to `service_catalog`, `recommended_services_json` and `requires_technical_review` to `leads`, and seeds 15 multi-division draft services.
- **`009_create_knowledge_and_handoffs.sql` (Implemented — Phase C & partial E):** `knowledge_documents` (seeded with 4 draft policy/process docs) and `handoff_requests`.

### Planned Future Migrations (`010+`)
- **Phase B (Live Prompt / Tone Manager — Planned):** `app_settings` (`key VARCHAR(64) PK`, `value TEXT NOT NULL`, `updated_by VARCHAR(64) FK -> admin_users(id)`, `updated_at TIMESTAMPTZ`) for runtime `active_prompt_style`.
- **Phase E (Commercial Proposal Approvals — Planned):** `proposal_drafts` (`id VARCHAR(64) PK`, `lead_id VARCHAR(64) FK`, `version INTEGER NOT NULL`, `scope_summary TEXT NOT NULL`, `commercial_terms_json JSONB`, `status VARCHAR(24) NOT NULL DEFAULT 'draft'`, `approved_by VARCHAR(64) FK`, `approved_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ`).

---

## 4. Security & Authentication Design

1. **CLI Bootstrap (`backend/create_admin.py`):** Interactive or env-driven CLI script to create the first `admin` user. Never ship hardcoded default credentials.
2. **Session Cookies:**
   - On `POST /api/admin/auth/login`, verify `argon2` hash, generate 32-byte `secrets.token_urlsafe(32)`, store only its `SHA-256` digest in `admin_sessions`, and set cookie `admin_session` with `HttpOnly=True`, `SameSite="lax"`, `Secure=(app_env == "production")`, `Max-Age=28800` (8 hours).
3. **FastAPI Auth Dependencies (`backend/app/admin_auth.py`):**
   - `get_current_admin_user`: reads cookie, hashes token, verifies active non-expired session and `user.is_active == True`.
   - `require_operator`: allows `operator` or `admin`.
   - `require_admin`: allows `admin` only (`403 Forbidden` otherwise).
4. **CORS & CSRF Protection:**
   - Enable `allow_credentials=True` on CORS with explicit origins only (never `*`).
   - Verify `Origin` / `Referer` header on all mutating `/api/admin/*` requests (`POST`, `PATCH`, `PUT`, `DELETE`).
5. **Audit Trail:**
   - Every create, update, approve, delete, login, and prompt-switch writes an `audit_logs` row capturing `actor_user_id`, `action`, `entity_type`, `entity_id`, and non-sensitive metadata (never passwords or raw API keys).

---

## 5. Backend API Surface (`/api/admin/...`)

### Auth
- `POST /api/admin/auth/login` — Email + password login; sets `HttpOnly` cookie.
- `POST /api/admin/auth/logout` — Revokes session and clears cookie.
- `GET /api/admin/auth/me` — Returns current user (`id`, `email`, `full_name`, `role`).

### Conversations & Images (Phase A)
- `GET /api/admin/conversations` — Paginated list with filters (`q`, `preferred_language`, `has_attachments`, `status`).
- `GET /api/admin/conversations/{id}` — Full ordered messages, attachment URLs, and stored `visual_summary` per image.
- `DELETE /api/admin/conversations/{id}` (`admin` only) — Deletes conversation, messages, attachment records, and removes image files from `uploads/`, recording an audit event.

### Prompt / Tone Manager (Phase B)
- `GET /api/admin/prompts` (`admin` only) — Lists available `prompts/*.md` presets and the currently active style.
- `GET /api/admin/prompts/{style}` / `PUT /api/admin/prompts/{style}` (`admin` only) — Read/update a `.md` prompt file safely (strict filename validation, writes audit log).
- `POST /api/admin/prompts/active` (`admin` only) — Switches `active_prompt_style` in `app_settings` live without restarting `uvicorn`.

### Service Catalogue & Knowledge Base (Phase C)
- `GET /api/admin/services`, `POST /api/admin/services`, `PATCH /api/admin/services/{id}`, `POST /api/admin/services/{id}/approve` (`admin` only for writes/approvals).
- `GET /api/admin/knowledge`, `POST /api/admin/knowledge`, `PATCH /api/admin/knowledge/{id}`, `POST /api/admin/knowledge/{id}/approve` (`admin` only for writes/approvals).

### Leads & Customer Profiles (Phase D)
- `GET /api/admin/leads`, `GET /api/admin/leads/{id}`, `PATCH /api/admin/leads/{id}` (`operator` + `admin`).
- `PATCH /api/admin/leads/{id}/facts/{fact_id}` — Confirm, correct, or reject an AI-extracted fact (`source="operator"`).
- `POST /api/admin/leads/{id}/notes` — Add internal sales note.

### Handoffs, Quote Approvals, Analytics & Users (Phase E)
- `GET /api/admin/handoffs`, `PATCH /api/admin/handoffs/{id}` (`operator` + `admin`).
- `GET /api/admin/proposals`, `POST /api/admin/proposals/{id}/approve` (`admin` only; enforces `ADR-003`).
- `GET /api/admin/analytics/summary` — Counts of conversations, messages, image shares, language breakdown (`auto`/`en`/`bn`), open handoffs, and leads by stage.
- `GET /api/admin/audit-logs` (`admin` only) — Paginated filterable audit trail.
- `GET /api/admin/users`, `POST /api/admin/users`, `PATCH /api/admin/users/{id}` (`admin` only).

### AI Provider Configuration
- `GET /api/admin/ai-config`, `POST /api/admin/ai-config/test-connection`, `POST /api/admin/ai-config/credentials`, `PATCH /api/admin/ai-config/model`, and `GET /api/admin/ai-config/audit-history` (`admin` only).
- Reuses the Phase 4.1 encrypted credential store and runtime resolver. Candidate API keys must pass a bounded real Gemini connectivity check; a short-lived HMAC token binds activation to the tested key, model, provider, and Admin. No raw key is returned or audited.
- Connection testing is origin-protected and rate-limited; activation and model changes are transactional and use the approved model allowlist.

---

## 6. Frontend Pages (`frontend/app/admin/`)

All pages share the existing warm light/dark CSS variables from `frontend/app/globals.css` and wrap in a dedicated `frontend/app/admin/layout.tsx` (with auth check, left admin navigation, role-aware menu items, theme toggle, and logout button):

| Route | Purpose | Roles |
|---|---|---|
| `/admin/login` | Clean email + password sign-in form | Public |
| `/admin` | Overview KPIs (total chats, images shared, open handoffs, leads by stage) + recent activity | `operator`, `admin` |
| `/admin/conversations` | Searchable table of all conversations (language badge, message count, image badge, timestamp) | `operator`, `admin` |
| `/admin/conversations/[id]` | Full chat transcript, inline image thumbnails with lightbox, AI `visual_summary` panel, and admin delete action | `operator`, `admin` |
| `/admin/leads` & `/admin/leads/[id]` | Lead pipeline list + detail view with editable facts (`AI-extracted` vs `Operator-confirmed` badges) and internal notes | `operator`, `admin` |
| `/admin/services` | Manage agency Service Catalogue & Knowledge docs with `Draft` / `Approved` / `Archived` workflow | View: both · Edit/Approve: `admin` |
| `/admin/prompts` | Switch active prompt preset (`human` / `classic` / custom) and live-edit `prompts/*.md` with preview | `admin` |
| `/admin/handoffs` | Queue of human escalation requests and draft proposals awaiting commercial approval | Handoffs: both · Quote approval: `admin` |
| `/admin/audit` | Searchable audit log of all admin/operator changes + analytics breakdown | `admin` |
| `/admin/users` | Create/deactivate operators and admins | `admin` |
| `/admin/usage` | AI usage/spending dashboard and Gemini provider configuration | Both; provider configuration is Admin-only |

---

## 7. Recommended Phased Build Order

Build one vertical slice at a time so every phase is immediately usable and tested:

1. **Phase A — Auth + Conversations & Images Inbox** *(works immediately with today's data)*
   - Migration `005`, `create_admin.py`, `admin_auth.py`, login/logout, `/admin/login`, `/admin`, `/admin/conversations`, `/admin/conversations/[id]` (with uploaded image viewer + `visual_summary` + delete), and basic audit log viewer.
2. **Phase B — Live Prompt / Tone Manager** *(works immediately with today's `prompts/`)*
   - Migration `006`, `/api/admin/prompts*`, `llm_adapter.py` reading active preset from `app_settings` (falling back to `.env`), and `/admin/prompts` editor UI.
3. **Phase C — Service Catalogue & Knowledge Manager** *(unblocks Milestone 2 recommendations)*
   - Migration `007`, `/api/admin/services*` & `/api/admin/knowledge*`, `/admin/services` approval UI.
4. **Phase D — Leads, Customer Profiles & Fact Correction** *(pairs with Milestone 2 extraction)*
   - Migration `008`, `/api/admin/leads*`, `/admin/leads` & `/admin/leads/[id]` UI.
5. **Phase E — Handoffs, Commercial Approvals, Analytics & User Management** *(completes Milestone 3)*
   - Migration `009`, `/api/admin/handoffs*`, `/api/admin/proposals*`, `/api/admin/analytics/summary`, `/api/admin/users*`, and remaining UI pages.
6. **AI Provider Configuration** *(implemented with the existing Phase 4.1 credential foundation)*
   - Provides Admin-only Gemini key test/activation, approved model selection, secret-safe audit history, and Admin dashboard controls without changing the environment fallback.

---

## 8. Testing & Verification Requirements

Each phase is done only when:
- **Backend pytest coverage** verifies: unauthenticated requests return `401`; `operator` cannot hit `admin`-only endpoints (`403`); valid login sets `HttpOnly` cookie and logout revokes session; mutating actions write `audit_logs`; deleting a conversation removes its local image files from `uploads/`; prompt editor rejects path traversal.
- **Frontend verification:** `npm --prefix frontend run lint` and `npm --prefix frontend run build` pass with zero errors.
- **Documentation:** `milestone.md` and `docs/17-full-functionality-checklist.md` are updated with verified status.

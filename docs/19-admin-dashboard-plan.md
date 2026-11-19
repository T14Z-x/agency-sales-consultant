# 19 — Admin & Operator Dashboard Implementation Plan

**Status:** Phase A implemented and locally verified; Phases B–E remain planned.<br>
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
| **Approve commercial quotes / binding scope (`ADR-003`)** | ❌ | ✅ |
| View Service Catalogue & Knowledge Base | ✅ | ✅ |
| Create, edit, approve, or archive Services & Knowledge Docs | ❌ | ✅ |
| View, edit, or switch active Prompt/Tone (`prompts/*.md`) | ❌ | ✅ |
| View Analytics & Audit Logs | Read-only (own/lead metrics) | Full access |
| Manage Admin/Operator user accounts & roles | ❌ | ✅ |

---

## 3. Database Schema & Migrations

All schema changes use numbered, idempotent SQL migrations in `backend/migrations/` (never `create_all` in production).

### Phase A — `005_create_admin_auth_and_audit.sql`
- **`admin_users`**: `id VARCHAR(64) PK`, `email VARCHAR(255) UNIQUE NOT NULL`, `password_hash TEXT NOT NULL`, `full_name VARCHAR(255) NOT NULL`, `role VARCHAR(16) NOT NULL CHECK (role IN ('admin', 'operator'))`, `is_active BOOLEAN NOT NULL DEFAULT TRUE`, `created_at TIMESTAMPTZ`, `last_login_at TIMESTAMPTZ`.
- **`admin_sessions`**: `id VARCHAR(64) PK`, `user_id VARCHAR(64) FK -> admin_users(id) ON DELETE CASCADE`, `token_hash VARCHAR(64) UNIQUE NOT NULL`, `expires_at TIMESTAMPTZ NOT NULL`, `revoked_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ`.
- **`audit_logs`**: `id VARCHAR(64) PK`, `actor_user_id VARCHAR(64) FK -> admin_users(id) ON DELETE SET NULL`, `action VARCHAR(64) NOT NULL`, `entity_type VARCHAR(64) NOT NULL`, `entity_id VARCHAR(64) NOT NULL`, `metadata_json JSONB`, `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`.

### Phase B — `006_create_app_settings.sql`
- **`app_settings`**: `key VARCHAR(64) PK`, `value TEXT NOT NULL`, `updated_by VARCHAR(64) FK -> admin_users(id)`, `updated_at TIMESTAMPTZ`.
  - Stores runtime-switchable settings such as `active_prompt_style` (overrides `.env` `LLM_PROMPT_STYLE` without restarting `uvicorn`).

### Phase C — `007_create_service_catalog_and_knowledge.sql`
- **`service_catalog`**: `id VARCHAR(64) PK`, `slug VARCHAR(64) UNIQUE NOT NULL`, `name VARCHAR(160) NOT NULL`, `description TEXT NOT NULL`, `capabilities_json JSONB NOT NULL`, `exclusions_json JSONB NOT NULL`, `approval_status VARCHAR(24) NOT NULL DEFAULT 'draft'` (`draft`, `approved`, `archived`), `version INTEGER NOT NULL DEFAULT 1`, `approved_by VARCHAR(64) FK`, `approved_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
- **`knowledge_documents`**: `id VARCHAR(64) PK`, `title VARCHAR(255) NOT NULL`, `category VARCHAR(64) NOT NULL` (`faq`, `process`, `policy`, `portfolio`, `agency_profile`), `audience VARCHAR(32) NOT NULL DEFAULT 'customer_facing'` (`customer_facing`, `internal_only`), `content TEXT NOT NULL`, `approval_status VARCHAR(24) NOT NULL DEFAULT 'draft'`, `approved_by VARCHAR(64) FK`, `approved_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.

### Phase D — `008_create_leads_and_profiles.sql`
- **`leads`**: `id VARCHAR(64) PK`, `conversation_id VARCHAR(64) UNIQUE FK -> conversations(id) ON DELETE SET NULL`, `contact_name`, `contact_email`, `contact_phone`, `company_name`, `stage VARCHAR(32)` (`new`, `discovery`, `qualified`, `handoff`, `won`, `lost`), `fit_level`, `intent_level`, `readiness_level`, `assigned_to VARCHAR(64) FK`, `created_at`, `updated_at`.
- **`profile_facts`**: `id VARCHAR(64) PK`, `lead_id VARCHAR(64) FK -> leads(id) ON DELETE CASCADE`, `field_name VARCHAR(64) NOT NULL`, `value_text TEXT NOT NULL`, `evidence_message_id VARCHAR(64) FK -> messages(id) ON DELETE SET NULL`, `source VARCHAR(24) NOT NULL` (`conversation`, `operator`, `system`), `confidence REAL`, `confirmation_status VARCHAR(24) NOT NULL DEFAULT 'unconfirmed'` (`unconfirmed`, `confirmed`, `corrected`, `rejected`), `updated_by VARCHAR(64) FK`, `updated_at TIMESTAMPTZ`.
- **`lead_notes`**: `id VARCHAR(64) PK`, `lead_id VARCHAR(64) FK`, `author_user_id VARCHAR(64) FK`, `body TEXT NOT NULL`, `created_at TIMESTAMPTZ`.

### Phase E — `009_create_handoffs_and_approvals.sql`
- **`handoff_requests`**: `id VARCHAR(64) PK`, `conversation_id VARCHAR(64) FK`, `lead_id VARCHAR(64) FK`, `reason VARCHAR(64) NOT NULL`, `status VARCHAR(24) NOT NULL DEFAULT 'open'` (`open`, `in_progress`, `resolved`), `assigned_to VARCHAR(64) FK`, `resolution_note TEXT`, `created_at`, `resolved_at TIMESTAMPTZ`.
- **`proposal_drafts`**: `id VARCHAR(64) PK`, `lead_id VARCHAR(64) FK`, `version INTEGER NOT NULL`, `scope_summary TEXT NOT NULL`, `commercial_terms_json JSONB`, `status VARCHAR(24) NOT NULL DEFAULT 'draft'` (`draft`, `approved`, `superseded`), `approved_by VARCHAR(64) FK`, `approved_at TIMESTAMPTZ`, `created_at TIMESTAMPTZ`.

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

---

## 8. Testing & Verification Requirements

Each phase is done only when:
- **Backend pytest coverage** verifies: unauthenticated requests return `401`; `operator` cannot hit `admin`-only endpoints (`403`); valid login sets `HttpOnly` cookie and logout revokes session; mutating actions write `audit_logs`; deleting a conversation removes its local image files from `uploads/`; prompt editor rejects path traversal.
- **Frontend verification:** `npm --prefix frontend run lint` and `npm --prefix frontend run build` pass with zero errors.
- **Documentation:** `milestone.md` and `docs/17-full-functionality-checklist.md` are updated with verified status.

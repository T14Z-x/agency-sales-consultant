# Milestone 1 — Development Foundation

**Status:** In progress<br>
**Scope:** Establish the local development foundation and build the first website-chat slice.<br>
**Related requirements:** FR-001, FR-002, FR-005, NFR-005, NFR-007

## Done

- Added a FastAPI backend shell and a Next.js + TypeScript frontend shell.
- Added local PostgreSQL configuration, SQLAlchemy models, and an initial SQL migration.
- Added a migration runner and environment-based backend settings.
- Added the health endpoint and conversation API.
- Connected the conversation API to PostgreSQL; conversations and messages now persist in the database.
- Added ordered message storage and duplicate client message ID rejection.
- Connected the frontend chat form to the API, with sending state and user-visible errors.
- Added a Google Gemini Developer API adapter using configurable `gemini-3.1-flash-lite`, bounded HTTP retries, a request timeout, stateless provider requests, and Pydantic response validation.
- Applied both database migrations to the local PostgreSQL instance.
- Added backend tests for health, conversation creation, ordered messages, duplicate IDs, input limits, and missing conversations.
- Verified the backend tests: **14 passed**.
- Verified the frontend production build: **succeeded**.
- Smoke-tested conversation creation and message submission against PostgreSQL.
- Restarted the API process and verified the conversation remained available.
- Verified an unconfigured provider returns HTTP 503 while preserving the prospect's message; retrying with the same message ID is covered by tests.
- Verified that Google accepts the configured API key and recognizes `gemini-3.8-flash`; generation on that model returned `504 DEADLINE_EXCEEDED`.
- A synthetic Interactions API test succeeded with `gemini-3.1-flash-lite`; switched the local default to this lower-latency model after `gemini-3.8-flash` timed out.
- Added handling and a regression test for the SDK's timeout exception.
- Started both local development servers; the frontend returned HTTP 200 and backend health reported PostgreSQL connected.
- Submitted a synthetic chat message from the browser and received a valid assistant reply through the full frontend, API, response-validation, and Gemini path.
- Added a prompt-level repeat-avoidance rule, one bounded repair attempt for an exact repeated assistant reply, and rejection if the model still repeats after repair.
- Added a dark, read-only node canvas beside the chat, showing actual backend stages and timing, including provider failures and idempotent reply replays.
- Replaced the customer-facing two-panel layout with a responsive dark consultation workspace, service-interest prompts, a mobile navigation drawer, and the existing language selector. Service cards prefill visitor intent without claiming unapproved agency offerings; unavailable navigation remains disabled. The backend request-trace behavior is unchanged.
- Prepared GitHub publishing: added a least-privilege CI workflow, contributor/security guidance, expanded secret/build-artifact ignores, and repository-specific badges for `t14z-x/agency-sales-consultant`.
- Initialized a local `main` branch and configured the intended `origin`; no files have been committed or pushed.
- Added the owner-selected MIT license. The requested GitHub visibility is private; the remote repository still needs to be created.

## Not done yet

- **Privacy review:** Requests use `store=False`, but message text is still sent to Google. Use synthetic/test data until the provider's data terms and privacy requirements are reviewed.
- **Production safeguards:** Authentication/session access control, rate limiting, audit logging, and an actual human-handoff destination are not implemented.

## Next steps

1. Review Google's data terms/privacy requirements before sending real prospect data.
2. Measure response latency and check model limits and any provider charges during further synthetic testing.
3. Add authentication/session access control, rate limiting, audit logging, and a real human-handoff destination before production.
4. Create the private GitHub repository at the configured remote, then review the file list and explicitly approve a commit/push.

## Current limitations

- The current API is a development prototype, not production-ready.
- The configured Google model is now verified end-to-end with synthetic data; latency, quotas, and production reliability still need evaluation.
- The flow view reports actual stage results after a request completes; it is not an editable n8n/LangGraph builder and does not stream internal progress live.
- No prices, delivery estimates, or commercial commitments are generated.

## Milestone 2 progress — language and discovery foundation

- Added a stored `preferred_language` conversation field with a migration.
- Added automatic language matching and explicit Bangla/English selection to the local chat.
- Added model instructions for Bengali-script Bangla, Romanized Banglish, English and mixed-language messages.
- Disabled specific agency service claims and recommendations until an approved service catalogue is provided.
- Added focused API and provider tests; the backend suite reports 18 passed.
- The frontend production build succeeded. Python syntax checks and `git diff --check` passed.
- Live Bangla/Banglish response quality has not been evaluated with the model or fluent speakers.
- The previously running local API was stale and did not expose language fields. Applied migration `003_add_conversation_language.sql`, restarted the API, and verified its health and OpenAPI language fields.
- Other existing databases still need migration `003_add_conversation_language.sql` before they can use the updated application.

## Image sharing and vision understanding (implemented; verified locally)

- Added migration `004_create_message_attachments.sql` and `MessageAttachment` ORM model enforcing at most 1 image per message.
- Added local disk storage (`backend/app/storage.py`, git-ignored `uploads/`) with magic-byte validation (PNG, JPEG, WebP) and 5 MB chunked upload limit.
- Added `POST /api/conversations/{id}/attachments` and `GET /api/conversations/{id}/attachments/{attachment_id}` endpoints, plus optional `attachment_id` support on `POST /api/conversations/{id}/messages` (with required non-empty text and safe retry reuse).
- Added multimodal Gemini vision support (`generate_reply_with_image`) returning a validated `{ content, visual_summary }` JSON payload; follow-up turns receive `[Attached image summary: ...]` in the transcript without re-sending image bytes.
- Added image picker, client-side validation, preview chip, and chat-bubble image display to the Next.js frontend.
- Added `python-multipart==0.0.9` to `backend/requirements.txt`.
- Updated SQLAlchemy to `2.0.58`; the previous `2.0.36` pin failed to map optional attachment relationships on Python 3.14.
- Diagnosed the reported failure: the active Uvicorn process predated the image routes, and its database had not applied migration 004. Upload requests reached the old API and returned 404.
- Applied migration 004 locally and restarted Uvicorn with `--reload`; OpenAPI now exposes both attachment routes.
- Verified a synthetic image from the browser through upload, Gemini visual analysis, assistant reply, and chat image display. The factual visual summary was persisted; temporary test data was cleaned up.
- Backend suite: **28 passed**. Frontend lint and production build succeeded.
- Other databases still need `004_create_message_attachments.sql` applied, and the API process must be restarted after backend code changes.

## Admin & Operator Dashboard — Phase A (implemented; verified locally)

- Added migration `005_create_admin_auth_and_audit.sql` (`admin_users`, `admin_sessions`, `audit_logs`) and SQLAlchemy models (`AdminUser`, `AdminSession`, `AuditLog`).
- Added Argon2 password hashing (`argon2-cffi==23.1.0`), `HttpOnly` session cookie auth, 2-role RBAC (`admin`, `operator`), origin checks, and audit logging in `backend/app/admin_auth.py`.
- Added CLI bootstrap script `backend/create_admin.py` to create/update admin or operator accounts without hardcoded credentials.
- Added `/api/admin/*` routes (`auth/login`, `auth/logout`, `auth/me`, `overview`, `conversations`, `conversations/{id}`, `DELETE conversations/{id}` with disk image cleanup, and `audit-logs`).
- Added `/admin` Next.js workspace (`/admin/login`, `/admin`, `/admin/conversations`, `/admin/conversations/[id]` with image lightbox + AI visual summaries + admin delete, and `/admin/audit`).
- Added backend RBAC, auth, deletion, and audit log tests in `backend/tests/test_admin.py`.
- Installed `argon2-cffi==23.1.0`, applied migration `005`, created a local dev admin account, and verified live routes (`/health` 200, `/api/admin/auth/me` 401, `/admin/login` 200).
- Backend suite: **34 passed**. Frontend lint and production build succeeded.
- Diagnosed the admin UI stuck at “Checking admin session…”: Next.js development and production builds shared `.next`, leaving the running dev server with missing chunks (404s and `Cannot find module`).
- Separated development output into `.next-dev`, retained production output in `.next`, and documented the secure CLI admin-account setup. CORS preflight and the active admin API routes were verified.

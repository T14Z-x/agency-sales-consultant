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

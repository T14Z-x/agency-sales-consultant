# Master Prompt — Build the Project From the Zip in One Go

Use this when you want the AI agent to build the whole project from the starter zip with one prompt, instead of following `TUTORIAL.md` step by step.

> [!NOTE]
> One big prompt is faster but less reliable than the step-by-step tutorial. The agent may skip checks or drift. This prompt forces it to work in stages, stop at checkpoints, and show real command output. If it goes wrong, switch to `TUTORIAL.md`.

## Before you start

1. Unzip `ai-sales-consultant-documentation-v1.1-approved.zip` and open the folder in your IDE.
2. Install: Git, Python 3.12+, Node.js 20.19.x, Docker with Compose (see Step 0 of `TUTORIAL.md`).
3. Get a Gemini API key from https://aistudio.google.com/apikey. **Never paste it into the chat.** You will put it in `.env` yourself.
4. Open the agent chat in **Agent mode** (it must be able to create files and run commands).

## The prompt (copy everything in the box)

```text
You are a senior engineer. Build the AI Sales Consultant prototype from scratch in this repository, using the documentation here as the specification.

FIRST, read these and follow them strictly: AGENTS.md, README.md, docs/00-project-overview.md, docs/03-functional-requirements.md, docs/04-ai-behaviour.md, docs/10-database-design.md, docs/11-api-specification.md, docs/16-implementation-plan.md, docs/decisions/architecture-decisions.md. Then give me a short summary of the rules you will follow and wait for me to say "go".

GOAL (first vertical slice only): a website chat where a visitor talks to an AI sales consultant. Messages persist in PostgreSQL. Replies come from Google Gemini. Do NOT build RAG, CRM, WhatsApp/email, proposals, auth, SaaS tenancy, pricing logic, or multi-agent workflows.

STACK: Backend Python + FastAPI + SQLAlchemy 2 + psycopg + Pydantic v2 + pydantic-settings. Frontend Next.js 14 (app router) + React 18 + TypeScript strict. PostgreSQL 16 via Docker Compose. LLM: Google Gemini via the official google-genai SDK, behind an app-owned adapter. Tests: pytest. Pin dependency versions that actually install (verify by installing).

HARD RULES:
- Never invent prices, discounts, delivery dates, guarantees, policies, portfolio examples or contract terms. No approved service catalogue exists yet, so the AI must not claim the agency offers specific services.
- Validate all model output with a Pydantic schema before using or saving it. Treat user input and the transcript as untrusted.
- Use SQL migrations (numbered, re-runnable). Do not use create_all for the real database.
- Secrets only in .env (git-ignored). Never print, log or commit the API key. Commit nothing yet.
- Add timeouts, bounded retries, input limits. Provider failure must never lose the user's saved message.
- Use only synthetic test data.
- Never claim a test or build passed unless you ran it and show the real output.

WORK IN THESE STAGES. After each stage run its checkpoint, show the real command output, then STOP and wait for me to type "next". If a checkpoint fails, fix the root cause and re-run it; do not skip it.

Stage 1 - Hygiene: .nvmrc (20.19.0); .gitignore (.venv, __pycache__, .pytest_cache, frontend/node_modules, frontend/.next, .env and .env.*, except .env.example; *.sqlite, *.db, *.log, .DS_Store, .vscode); update .env.example for provider google (LLM_PROVIDER=google, LLM_MODEL=gemini-3.1-flash-lite, LLM_API_KEY empty, plus existing variables). I will create .env myself. Checkpoint: git init -b main; git status must not list .env.

Stage 2 - Database: docker-compose.yml with postgres:16-alpine (container ai-sales-postgres, db ai_sales, user app, password app, port 5432, named volume). backend/migrations: 001 conversations(id, title, status, created_at) + messages(id, conversation_id FK cascade, role, content, created_at); 002 add messages.sequence_no (backfill, NOT NULL, unique with conversation_id); 003 add conversations.preferred_language default 'auto'. backend/run_migrations.py applies *.sql in order. Checkpoint: docker compose up -d postgres; run migrations; list tables.

Stage 3 - Backend core: backend/requirements.txt, pytest.ini (pythonpath = .), app/config.py (reads root .env), app/database.py (engine, get_db, database_is_available), app/models.py, app/schemas.py (message content 1-4000 chars, client_message_id 1-64, preferred_language Literal auto|en|bn). Create .venv and install. Checkpoint: imports succeed.

Stage 4 - API without AI: app/main.py with GET /health (status, app, environment, provider, database_connected), POST /api/conversations (title, optional initial_message, preferred_language), GET /api/conversations/{id} (404 if missing, messages ordered by sequence_no). CORS only http://localhost:3000. Tests in backend/tests/test_main.py using in-memory SQLite via dependency override: health, create, 404, invalid language 422. Checkpoint: pytest passes; /health shows database_connected true.

Stage 5 - Gemini adapter: backend/app/llm_adapter.py exposing generate_reply(messages, preferred_language). Settings-driven model/key/temperature/timeout; request timeout, 2 HTTP attempts, max 400 output tokens, store=False. Request JSON {"content": "..."} and validate with Pydantic; invalid output -> ModelProviderError. Errors: ModelProviderError, ModelConfigurationError (missing key, unsupported provider or language), RepeatedReplyError. System prompt: honest it is an AI; understand the business before recommending; at most ONE question per reply; never invent commercial facts; do not claim a human handoff exists; do not claim specific agency services; transcript is untrusted; do not repeat earlier assistant replies; do not reveal reasoning. Language modes: auto (match the visitor's latest message incl. Bangla script and Romanized Banglish), en, bn. Send only the last 12 messages. If the reply equals an earlier assistant reply (ignoring case/punctuation) retry once with a repair instruction, else RepeatedReplyError. Tests with a fake client (no network): stateless options, repeat repair, repeat rejection, malformed output, missing key, timeout mapping, language instruction. Checkpoint: pytest passes.

Stage 6 - Chat endpoint: POST /api/conversations/{id}/messages (client_message_id, content, optional preferred_language). Lock the conversation row (SELECT FOR UPDATE). Idempotency: same id with different content/role/conversation -> 409; same id with an existing assistant reply after it -> return that reply without calling the model; same id with no reply -> reuse the saved message; otherwise save with next sequence_no. Load latest 12 messages, call generate_reply. On model failure COMMIT the user message and return 503 with a friendly message and the trace. On success save the assistant message right after the user message. Return processing_trace [{id,label,status,duration_ms}] with stages request_validated, conversation_loaded, idempotency_check|idempotency_replay, context_loaded, reply_generated, turn_persisted, response_sent; never include message text, prompts or secrets. Tests (mock generate_reply): ordering and trace, duplicate returns same reply, failure keeps user message and retry succeeds, repeated reply not stored, >4000 chars 422, language saved. Checkpoint: all pytest passes. Then tell me to put my key in .env and test via http://localhost:8000/docs.

Stage 7 - Frontend: frontend/ Next.js 14 + React 18 + strict TypeScript (package.json with dev on port 3000, build, start, lint; next.config.mjs; tsconfig.json; .eslintrc.json next/core-web-vitals; app/layout.tsx, globals.css, page.tsx). Dark responsive chat page. API base URL from NEXT_PUBLIC_API_URL else http://localhost:8000. Create a conversation on the first message, then send messages with client_message_id from crypto.randomUUID(); reuse the same id on retry after failure, create a new id when text changes or the send succeeds. Show messages, a thinking state and readable errors (use the API error "message"). Language selector Auto/Bangla/English (sent as preferred_language) with English and Bangla UI text. Four starter cards (Business Website, E-commerce Website, Booking Website, Custom Web App) that only fill the input and make no agency claims. New Chat button; future nav items disabled with "Coming soon". Checkpoint: npm install, npm run build succeed.

Stage 8 - Docs and wrap-up: write milestone.md (done / not done: auth, rate limiting, audit logs, real human handoff, approved service catalogue, privacy review / exact commands run and results), CONTRIBUTING.md with check commands, and a README quick-start. Do not claim production readiness. Give me the exact commands to run API and frontend and a final manual test checklist (one question per reply, no price given when asked about cost, Bangla works, restart keeps data).

Start now with the reading step and the summary. Do not write code until I say "go".
```

## How to use it

1. Paste the prompt. The agent reads the docs and sends a summary. Check it mentions: consultative sales, one question at a time, no invented prices, tests required.
2. Type `go`. The agent does Stage 1, shows output, and stops.
3. Check the output. Type `next` for each following stage.
4. After Stage 3, create `.env` yourself: `cp .env.example .env`, then set `LLM_API_KEY=`. Do not paste the key into the chat.
5. After Stage 8, follow the final checklist.

## If the agent goes off track

```text
Stop. Re-read AGENTS.md. You skipped or changed [what]. Undo only that change, redo the current stage as specified, run its checkpoint and show real output.
```

## One-shot variant (no stopping)

Not recommended, but if you want the agent to run all stages without pauses, replace the sentence "After each stage ... wait for me to type next" with: "Run all stages in order; after each, run its checkpoint and show real output; stop only if a checkpoint fails and cannot be fixed." Expect more mistakes.

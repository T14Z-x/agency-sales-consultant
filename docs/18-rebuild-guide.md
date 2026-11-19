# 18 — Rebuild Guide (From Documentation Baseline to Working Prototype)

**Document version:** 1.0.0<br>
**Applies to:** Current prototype state (Milestone 1 + Milestone 2 language/discovery foundation)<br>
**Purpose:** Step-by-step engineering guide to recreate this codebase from scratch—either starting from the initial `ai-sales-consultant-documentation-v1.zip` documentation package or an empty repository.

> [!IMPORTANT]
> This guide reproduces the **current local development prototype**, not a production-ready system. Authentication, session access control, rate limiting, audit logging, real human handoff, and an approved service catalogue/knowledge base are intentionally not implemented yet. Do not send real prospect data until the privacy and security gates in [`12-security-privacy.md`](12-security-privacy.md) and [`17-full-functionality-checklist.md`](17-full-functionality-checklist.md) are met.

---

## 1. Starting Point vs. Rebuilt Project

### What the starter package (`ai-sales-consultant-documentation-v1.zip`) provides
The starter zip contains **25 documentation and instruction files** and **no application code**:
- `AGENTS.md`, `README.md`, `.env.example`
- `ai-instructions/` (`coding-rules.md`, `implementation-guidelines.md`, `project-context.md`)
- `docs/00-project-overview.md` through `docs/14-development-roadmap.md`
- `docs/decisions/README.md`, `docs/decisions/architecture-decisions.md`
- `docs/glossary.md`, `docs/task-template.md`

### What you will build by following this guide

| Component | Path | Status |
|---|---|---|
| Local PostgreSQL container | `docker-compose.yml` | `implemented` |
| Idempotent SQL migrations + runner | `backend/migrations/001–003`, `backend/run_migrations.py` | `implemented` |
| FastAPI conversation API + traces | `backend/app/main.py`, `schemas.py`, `models.py`, `database.py`, `config.py` | `tested` |
| Google Gemini stateless JSON adapter | `backend/app/llm_adapter.py` | `tested` |
| Backend unit & API test suite (18 tests) | `backend/tests/test_main.py`, `backend/tests/test_llm_adapter.py` | `tested` |
| Next.js 14 dark consultation chat UI | `frontend/app/page.tsx`, `layout.tsx`, `globals.css` | `implemented` |
| Bilingual Auto / Bangla / English flow | Frontend selector + `preferred_language` column + prompt rules | `in_progress` (needs fluent-speaker live eval) |
| GitHub Actions CI + repo hygiene | `.github/workflows/ci.yml`, `.gitignore`, `.nvmrc`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` | `implemented` |
| LangGraph workflow, profile extraction, service catalogue, RAG, operator UI, auth, embeddable widget | Planned in [`16-implementation-plan.md`](16-implementation-plan.md) & [`17-full-functionality-checklist.md`](17-full-functionality-checklist.md) | `planned` |

---

## 2. Prerequisites

Install the following before rebuilding:

- **Python:** 3.14 (used in CI and `README.md`; Python 3.12+ is compatible with the current backend code)
- **Node.js:** `20.19.0` (pinned in `.nvmrc`; `frontend/package.json` requires `>=20.19.0 <21`)
- **Docker & Docker Compose:** for local PostgreSQL 16
- **Git:** for repository tracking and hygiene checks
- **Google Gemini Developer API Key:** required only for live LLM replies (not required to run the automated test suite)

---

## 3. Target Directory Structure

When finished, your repository layout should match:

```text
.
├── .env.example
├── .github/workflows/ci.yml
├── .gitignore
├── .nvmrc
├── AGENTS.md
├── CONTRIBUTING.md
├── LICENSE
├── README.md
├── SECURITY.md
├── docker-compose.yml
├── milestone.md
├── ai-instructions/
│   ├── coding-rules.md
│   ├── implementation-guidelines.md
│   └── project-context.md
├── backend/
│   ├── pytest.ini
│   ├── requirements.txt
│   ├── run_migrations.py
│   ├── app/
│   │   ├── __init__.py
│   │   ├── config.py
│   │   ├── database.py
│   │   ├── llm_adapter.py
│   │   ├── main.py
│   │   ├── models.py
│   │   └── schemas.py
│   ├── migrations/
│   │   ├── 001_create_conversations_and_messages.sql
│   │   ├── 002_add_message_sequence.sql
│   │   └── 003_add_conversation_language.sql
│   └── tests/
│       ├── test_llm_adapter.py
│       └── test_main.py
├── docs/
│   ├── 00-project-overview.md ... 14-development-roadmap.md
│   ├── 15-business-knowledge-inventory.md
│   ├── 16-implementation-plan.md
│   ├── 17-full-functionality-checklist.md
│   ├── 18-rebuild-guide.md
│   ├── glossary.md
│   ├── task-template.md
│   └── decisions/
│       ├── README.md
│       └── architecture-decisions.md
└── frontend/
    ├── .eslintrc.json
    ├── next.config.mjs
    ├── package.json
    ├── tsconfig.json
    └── app/
        ├── globals.css
        ├── layout.tsx
        └── page.tsx
```

---

## 4. Phase 0 — Repository & Specification Baseline

1. **Unpack the starter documentation** (`ai-sales-consultant-documentation-v1.zip`) into your working directory and initialize Git on `main`:
   ```bash
   git init -b main
   ```
2. **Add repository hygiene files:**
   - `.nvmrc`: set to `20.19.0`.
   - `.gitignore`: ignore `.venv/`, `__pycache__/`, `.pytest_cache/`, `frontend/node_modules/`, `frontend/.next/`, `frontend/out/`, `.env`, `.env.*` (while keeping `!.env.example`), local `*.db`/`*.sqlite`/`*.log`, `.DS_Store`, `.vscode/`.
   - `LICENSE` (MIT), `CONTRIBUTING.md`, `SECURITY.md`, and `milestone.md`.
3. **Update `.env.example`** for the chosen hosted provider (ADR-007):
   ```dotenv
   APP_ENV=development
   APP_SECRET_KEY=replace-me
   DATABASE_URL=postgresql+psycopg://app:app@localhost:5432/ai_sales
   REDIS_URL=redis://localhost:6379/0

   LLM_PROVIDER=google
   LLM_MODEL=gemini-3.1-flash-lite
   LLM_API_KEY=
   LLM_BASE_URL=
   LLM_TEMPERATURE=0.2
   LLM_TIMEOUT_SECONDS=30

   OLLAMA_BASE_URL=http://localhost:11434
   OLLAMA_MODEL=

   LOG_LEVEL=INFO
   OTEL_EXPORTER_OTLP_ENDPOINT=
   ```
4. **Create a local `.env` file** (untracked):
   ```bash
   cp .env.example .env
   ```
   Set `LLM_API_KEY` locally inside `.env`. Never commit `.env` or expose keys to the frontend.
5. **Align the specification docs** with the approved product decisions:
   - Record accepted decisions in `docs/decisions/architecture-decisions.md`:
     - **ADR-001:** Agency-first, SaaS-later.
     - **ADR-002:** Website chat is the first channel.
     - **ADR-003:** Human approval required for commercial commitments.
     - **ADR-005:** Hosted-first hybrid model strategy behind an application-owned adapter.
     - **ADR-007:** Google Gemini Developer API (`gemini-3.1-flash-lite`, stateless `store=false`).
   - Document language rules (`auto`, `en`, `bn`, Bengali script, Romanized Banglish, mixed-language) in `docs/04-ai-behaviour.md`, `docs/10-database-design.md`, and `docs/11-api-specification.md`.
   - Add planning docs `docs/15-business-knowledge-inventory.md`, `docs/16-implementation-plan.md`, and `docs/17-full-functionality-checklist.md`.

---

## 5. Phase 1 — PostgreSQL & SQL Migrations

### 5.1 Docker Compose (`docker-compose.yml`)
Provision PostgreSQL 16 locally with a named volume so conversations survive restarts:
- Image: `postgres:16-alpine`
- Container name: `ai-sales-postgres`
- Credentials: `POSTGRES_DB=ai_sales`, `POSTGRES_USER=app`, `POSTGRES_PASSWORD=app`
- Port mapping: `5432:5432`
- Volume: `postgres_data:/var/lib/postgresql/data`

### 5.2 Idempotent SQL Migrations (`backend/migrations/`)
Do **not** rely on `Base.metadata.create_all()` for PostgreSQL. Create three numbered, re-runnable SQL files:

1. **`001_create_conversations_and_messages.sql`**
   - Creates `conversations` (`id VARCHAR(64) PK`, `title`, `status`, `created_at TIMESTAMPTZ`).
   - Creates `messages` (`id VARCHAR(64) PK`, `conversation_id FK -> conversations(id) ON DELETE CASCADE`, `role`, `content TEXT`, `created_at TIMESTAMPTZ`).
   - Adds index `idx_messages_conversation_id`.
2. **`002_add_message_sequence.sql`**
   - Adds `sequence_no INTEGER` to `messages`.
   - Backfills existing rows using `ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY created_at, id)`.
   - Sets `sequence_no NOT NULL` and adds unique index `uq_messages_conversation_sequence` on `(conversation_id, sequence_no)`.
   - *Why:* Guarantees deterministic turn ordering and lets the backend find an exact assistant reply for a retried user message (`sequence_no + 1`).
3. **`003_add_conversation_language.sql`**
   - Adds `preferred_language VARCHAR(16) NOT NULL DEFAULT 'auto'` to `conversations`.

### 5.3 Migration Runner (`backend/run_migrations.py`)
Write a small runner that:
1. Reads `settings.database_url` and strips the `+psycopg` SQLAlchemy driver prefix (`postgresql+psycopg://` → `postgresql://`).
2. Connects via `psycopg.connect(...)` with `autocommit = True`.
3. Executes every `*.sql` file in `backend/migrations/` in sorted filename order.

Start Postgres and apply migrations:
```bash
docker compose up -d postgres
python backend/run_migrations.py
```

---

## 6. Phase 2 — Backend Core (`backend/`)

### 6.1 Dependencies & Pytest Config
Create `backend/requirements.txt` with pinned versions:
```text
fastapi==0.111.0
uvicorn[standard]==0.30.1
pydantic-settings==2.3.3
SQLAlchemy==2.0.36
alembic==1.14.0
psycopg[binary]==3.3.9
pytest==8.2.2
httpx==0.27.0
google-genai==3.4.0
httpx2==2.16.0
```

Create `backend/pytest.ini` so `pytest` resolves `app.*` imports when run inside `backend/`:
```ini
[pytest]
pythonpath = .
```

Install into a virtual environment:
```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
```

### 6.2 Configuration (`backend/app/config.py`)
Use `pydantic_settings.BaseSettings`:
- Load `Path(__file__).resolve().parents[2] / ".env"` with `case_sensitive=False` and `extra="ignore"`.
- Expose defaults for `app_name`, `app_env`, `app_secret_key`, `database_url`, `llm_provider="google"`, `llm_model="gemini-3.1-flash-lite"`, `llm_api_key=""`, `llm_base_url=""`, `llm_temperature=0.2`, `llm_timeout_seconds=30`.

### 6.3 Database Engine & Session (`backend/app/database.py`)
- Define `class Base(DeclarativeBase): pass`.
- Create `engine = create_engine(settings.database_url, pool_pre_ping=True)`.
- Create `SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)`.
- Provide FastAPI dependency `get_db()` (yields session, closes in `finally`).
- Provide `database_is_available()` executing `SELECT 1` inside a `try/except` block for `/health`.

### 6.4 SQLAlchemy Models (`backend/app/models.py`)
Define two ORM models mirroring the SQL migrations:
- **`Conversation`** (`conversations`): `id`, `title`, `status`, `preferred_language` (`default="auto"`, `server_default="auto"`), `created_at`, and `messages` relationship with `cascade="all, delete-orphan"` and `order_by="Message.sequence_no"`.
- **`Message`** (`messages`): `id`, `conversation_id` (FK to `conversations.id`), `sequence_no`, `role`, `content`, `created_at`, plus `UniqueConstraint("conversation_id", "sequence_no", name="uq_messages_conversation_sequence")`.

### 6.5 Pydantic Schemas (`backend/app/schemas.py`)
Enforce strict input limits and typed API responses:
- `ProcessingStep`: `id: str`, `label: str`, `status: Literal["completed", "failed", "replayed"]`, `duration_ms: float | None`.
- `Message` (`from_attributes=True`): `id`, `role`, `content`, `created_at`.
- `MessageResponse(Message)`: adds `processing_trace: list[ProcessingStep]`.
- `ConversationCreateRequest`: `title` (max 255), `initial_message` (optional, max 4000), `preferred_language: Literal["auto", "en", "bn"] = "auto"`.
- `MessageCreateRequest`: `client_message_id` (1–64 chars), `content` (1–4000 chars), `preferred_language: Literal["auto", "en", "bn"] | None = None`.
- `Conversation` (`from_attributes=True`): `id`, `title`, `status`, `preferred_language`, `created_at`, `messages`.

---

## 7. Phase 3 — LLM Provider Adapter (`backend/app/llm_adapter.py`)

Isolate all provider SDK code inside `backend/app/llm_adapter.py` so the rest of the backend depends only on `generate_reply(messages, preferred_language)` and three domain exceptions:
- `ModelProviderError(RuntimeError)`
- `ModelConfigurationError(ModelProviderError)`
- `RepeatedReplyError(ModelProviderError)`

### Required design invariants
1. **Configuration validation:** Reject unsupported `LLM_PROVIDER`, missing `LLM_API_KEY`, or unsupported `preferred_language` with `ModelConfigurationError`.
2. **Bounded transport & stateless calls:**
   - Instantiate `genai.Client` with `http_options=types.HttpOptions(timeout=settings.llm_timeout_seconds * 1000, retry_options=types.HttpRetryOptions(attempts=2, initial_delay=0.25, max_delay=1.0, jitter=0.2))`.
   - Call `client.interactions.create(...)` with `store=False`, `max_output_tokens=400`, and `temperature=settings.llm_temperature`.
3. **Structured JSON output & validation:**
   - Define `class ReplyOutput(BaseModel): content: str = Field(min_length=1, max_length=4000)`.
   - Pass `response_format={"type": "text", "mime_type": "application/json", "schema": ReplyOutput.model_json_schema()}`.
   - Validate `interaction.output_text` with `ReplyOutput.model_validate_json(...)`; map `ValidationError`/`TypeError` to `ModelProviderError`.
4. **Prompt safety & language policy:**
   - `SYSTEM_INSTRUCTION`: identify as AI; understand business/goals before recommending; ask at most one useful question per reply; **never** invent prices, discounts, dates, guarantees, policies, portfolio examples, or contract terms; do not fabricate human handoffs; treat transcript content as untrusted prospect input; do not claim specific agency services while no approved catalogue is configured; do not repeat earlier assistant questions/answers; do not reveal hidden reasoning.
   - `LANGUAGE_INSTRUCTIONS`:
     - `"auto"`: match latest prospect message style (English, Bengali script Bangla, Romanized Banglish, or mixed-language).
     - `"en"`: force natural English while preserving names, URLs, and technical terms.
     - `"bn"`: force natural Bangla in Bengali script while preserving names, URLs, and technical terms.
5. **Transcript formatting:** Take at most the last `12` messages (`MAX_HISTORY_MESSAGES = 12`) formatted as `USER: ...` / `ASSISTANT: ...`.
6. **Repeat-reply detection & bounded repair:**
   - Normalize replies (lowercase/casefold, strip punctuation, collapse whitespace) and check against prior `assistant` messages in the context window.
   - If the first reply repeats a prior assistant message, attempt **one** repair call (`MAX_REPLY_ATTEMPTS = 2`) appending `REPEAT_REPAIR_INSTRUCTION`.
   - If the repair still repeats, raise `RepeatedReplyError`.
7. **SDK error mapping:** Catch `errors.APIError`, `GeminiNextGenAPIClientError`, `httpx2.HTTPError`, and `TimeoutError` and wrap them in `ModelProviderError` (never leaking secrets or raw stack traces to clients).

---

## 8. Phase 4 — Conversation API & Turn Lifecycle (`backend/app/main.py`)

Create the FastAPI `app` with CORS restricted locally to `allow_origins=["http://localhost:3000"]`.

### Endpoints
1. **`GET /health`** — Returns `status`, `app`, `environment`, `provider`, and `database_connected`.
2. **`POST /api/conversations`** — Creates a `ConversationRecord` (UUID hex ID), optionally attaches `initial_message` as `sequence_no=1`, commits, and returns `Conversation`.
3. **`GET /api/conversations/{conversation_id}`** — Uses `selectinload(ConversationRecord.messages)`; returns `404` if missing.
4. **`POST /api/conversations/{conversation_id}/messages`** — Executes this exact sequence while appending `ProcessingStep` timings to `trace`:

| Step ID | Behavior |
|---|---|
| `request_validated` | Recorded after FastAPI/Pydantic validates `MessageCreateRequest`. |
| `conversation_loaded` | Loads `ConversationRecord` using `.with_for_update()` to lock the row and prevent concurrent sequence races (`404` if missing). |
| `idempotency_replay` or `idempotency_check` | Looks up `MessageRecord` by `payload.client_message_id`:<br>• If found with mismatched `role`/`conversation_id`/`content` → `409 Conflict`.<br>• If found and an `assistant` message already exists at `sequence_no + 1` → return that stored reply immediately with `status="replayed"`.<br>• If found with no reply yet → reuse the saved user message and continue to LLM generation.<br>• If not found → insert user message at `(max_sequence or 0) + 1` and `db.flush()`.<br>Updates `conversation.preferred_language` if provided. |
| `context_loaded` | Loads the most recent `12` messages ordered by `sequence_no DESC`, then reverses to chronological order. |
| `reply_generated` | Calls `generate_reply([(m.role, m.content) for m in history], preferred_language=conversation.preferred_language)`.<br>**Critical failure invariant:** On `ModelConfigurationError`, `RepeatedReplyError`, or `ModelProviderError`, record `reply_generated` as `failed`, **commit the user message** (`db.commit()`), record `turn_persisted`, and raise `503` with `{"message": ..., "processing_trace": ...}`. |
| `turn_persisted` | Inserts the `assistant` message at `user_message.sequence_no + 1` and commits (`IntegrityError` rolls back and returns `409`). |
| `response_sent` | Refreshes the assistant record and returns `MessageResponse` with `processing_trace`. |

> [!NOTE]
> The `processing_trace` contains only stage IDs, static descriptions, status, and millisecond durations—never prompts, message text, credentials, or hidden reasoning.

---

## 9. Phase 5 — Frontend Workspace (`frontend/`)

### 9.1 Project Configuration
- **`frontend/package.json`**: Next.js `14.2.35`, React `18.2.0`, React DOM `18.2.0`, TypeScript `5.4.5`, ESLint `8.57.0`, `eslint-config-next` `14.2.15`. Scripts:
  - `dev`: `next dev --hostname 0.0.0.0 --port 3000`
  - `build`: `next build`
  - `start`: `next start --hostname 0.0.0.0 --port 3000`
  - `lint`: `next lint`
- **`frontend/next.config.mjs`**: `reactStrictMode: true`.
- **`frontend/tsconfig.json`**: strict TypeScript with `bundler` module resolution and `@/*` path alias.
- **`frontend/.eslintrc.json`**: extends `next/core-web-vitals`.

### 9.2 Layout & Dark Theme (`frontend/app/layout.tsx`, `frontend/app/globals.css`)
- `layout.tsx` sets page metadata (`AI Sales Consultant`) and imports `globals.css`.
- `globals.css` implements a responsive dark consultation workspace (`#070a19` base, violet accents `#8b3dff`), Bangla-capable font stack starting with `"Noto Sans Bengali"`, mobile slide-over sidebar drawer, and accessible focus rings.

### 9.3 Interactive Chat Component (`frontend/app/page.tsx`)
Build a single `'use client'` page with:
1. **API base URL:** `process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8000'`.
2. **Bilingual UI Dictionary (`chatCopy`):** Complete `en` and `bn` strings for labels, placeholders, error messages, and 4 starter service cards (`Business Website`, `E-commerce Website`, `Booking Website`, `Custom Web App`).
   - Clicking a service card **only prefills the composer** with a discovery question—it does not auto-send or claim unapproved agency offerings.
3. **Auto language detection (`getInterfaceLanguage`):** When `languagePreference === 'auto'`, switches UI copy to `'bn'` if the current input or latest message matches `/[\u0980-\u09FF]/`; explicit `'en'` or `'bn'` always overrides auto.
4. **Navigation drawer:** Working `New Chat` button (resets state and `pendingMessageId`), plus disabled `Coming soon` items for `Conversations`, `My Projects`, `Proposals`, and `Help`. Supports mobile toggle and `Escape` key dismissal.
5. **Idempotent submission (`handleSubmit`):**
   - Lazily creates a conversation on the first turn via `POST /api/conversations` with `preferred_language`.
   - Generates `client_message_id` via `crypto.randomUUID()` and stores it in `pendingMessageId` ref.
   - Clears `pendingMessageId` when the user edits the input or when the turn succeeds—so clicking Send again immediately after a `503` error retries with the **same** `client_message_id`.
   - Extracts user-friendly error text from FastAPI's structured `{ detail: { message, processing_trace } }` or string `detail` payloads.

Install frontend dependencies:
```bash
cd frontend
npm ci
```

---

## 10. Phase 6 — Tests, CI & End-to-End Verification

### 10.1 Backend Test Suite (`backend/tests/`)
- **`test_main.py`:** Uses an in-memory SQLite database (`StaticPool`) via `app.dependency_overrides[get_db]` and monkeypatches `app.main.generate_reply`. Covers:
  1. `GET /health` response shape.
  2. Conversation creation with `initial_message` and `preferred_language`.
  3. Ordered storage and full 7-step `processing_trace`.
  4. Duplicate `client_message_id` returning the stored reply (`status == "replayed"`).
  5. Provider `ModelProviderError` returning `503`, keeping the user message persisted, and succeeding on retry with the same `client_message_id`.
  6. `RepeatedReplyError` returning `503` without saving the repeated reply.
  7. `404` on unknown conversation ID.
  8. `422` when content exceeds 4000 characters.
  9. `preferred_language` persistence and forwarding to `generate_reply`.
  10. `422` on unsupported language codes (e.g., `"fr"`).
- **`test_llm_adapter.py`:** Mocks `genai.Client` and mutates `llm_adapter.settings`. Covers:
  1. Stateless (`store=False`) JSON-schema request options, temperature, and prompt guardrails.
  2. One-shot repair when the first reply repeats a prior assistant turn.
  3. Raising `RepeatedReplyError` when the repair attempt still repeats.
  4. Raising `ModelProviderError` on malformed JSON output.
  5. Raising `ModelConfigurationError` when `LLM_API_KEY` is empty.
  6. Mapping SDK `APITimeoutError` to `ModelProviderError`.
  7. Injecting `"bn"` and `"en"` language instructions into `system_instruction`.

### 10.2 GitHub Actions CI (`.github/workflows/ci.yml`)
Configure two jobs triggered on push/PR to `main` and `workflow_dispatch`, with `permissions: { contents: read }`:
- **`backend`**: Python `3.14` → `pip install -r requirements.txt` → `python -m pytest -q` (in `backend/`).
- **`frontend`**: Node from `.nvmrc` → `npm ci` → `npm run build` (in `frontend/`).

### 10.3 Local Verification Checklist
Run these commands in order after rebuilding:

```bash
# 1. Start PostgreSQL and apply migrations
docker compose up -d postgres
python backend/run_migrations.py

# 2. Run backend tests
cd backend
python -m pytest -q
cd ..

# 3. Verify frontend production build
cd frontend
npm run build
cd ..

# 4. Run backend API (Terminal 1)
cd backend
uvicorn app.main:app --reload

# 5. Run frontend UI (Terminal 2)
cd frontend
npm run dev
```

Then verify live behavior with **synthetic data only**:
1. Check `http://localhost:8000/health` reports `"status": "ok"` and `"database_connected": true`.
2. Open `http://localhost:3000`, pick a starter card or type a synthetic message, and confirm an assistant reply returns.
3. Restart `uvicorn` and fetch `GET http://localhost:8000/api/conversations/<id>` to confirm persistence in PostgreSQL.
4. Test with `LLM_API_KEY` unset to verify the API returns HTTP `503` while preserving the prospect's message.

---

## 11. Common Pitfalls & Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `column conversations.preferred_language does not exist` | Database created before migration `003` was applied | Run `python backend/run_migrations.py` and restart `uvicorn`. |
| API missing `preferred_language` in `/openapi.json` | Old `uvicorn` process still running on port 8000 | Stop the stale server and restart `uvicorn app.main:app --reload`. |
| HTTP `503` `"AI service is not configured"` | `LLM_API_KEY` is blank in `.env` or `.env` is in the wrong directory | Ensure `.env` sits at the **repository root** (not inside `backend/`) with a valid `LLM_API_KEY`. |
| Frequent `504 DEADLINE_EXCEEDED` / timeouts | Using a slower model (e.g., `gemini-3.8-flash` timed out during ADR-007 testing) | Keep `LLM_MODEL=gemini-3.1-flash-lite` or adjust `LLM_TIMEOUT_SECONDS`. |
| Browser CORS errors | Frontend running on a different origin than `http://localhost:3000` | Run Next.js on `localhost:3000` or update `allow_origins` in `backend/app/main.py`. |
| `pytest` fails with `ModuleNotFoundError: No module named 'app'` | `pytest` invoked from repo root instead of `backend/` | Run `pytest` from inside `backend/` (where `pytest.ini` sets `pythonpath = .`). |

---

## 12. Where to Go Next

Once this baseline is rebuilt and verified, continue in order using the existing project roadmaps:
1. [`docs/15-business-knowledge-inventory.md`](15-business-knowledge-inventory.md) — Inventory and approve agency services, FAQs, and policies before enabling recommendations or RAG.
2. [`docs/16-implementation-plan.md`](16-implementation-plan.md) (Workstreams 4–5) — Add LangGraph typed workflow state, structured customer profile extraction with evidence, deterministic service matching, and `EVAL-001`–`EVAL-010`.
3. [`docs/17-full-functionality-checklist.md`](17-full-functionality-checklist.md) (Milestones 3–6) — Add operator review UI, real human handoff, production auth/rate-limiting/privacy controls, embeddable website widget, and pilot evaluation.

# Production Operations Runbook

**System:** AI Sales Consultant (Backend API & Supporting Services)
**Status:** Operational baseline for pre-production preparation (not yet deployed to production)
**Scope:** Deployment, configuration, database operations, backups, logging, attachment storage, retention maintenance, incident response, and go-live readiness.

> [!IMPORTANT]
> This runbook reflects the **actual verified implementation** in this repository. Where an infrastructure decision (hosting provider, TLS termination, domain, backup automation, log aggregation, or cloud object storage) has not been chosen or implemented, it is explicitly marked as **undecided** or **recommended** rather than implemented.

---

## Table of Contents

1. [Deployment Prerequisites](#1-deployment-prerequisites)
2. [Environment Configuration Reference](#2-environment-configuration-reference)
3. [Build and Start Procedures](#3-build-and-start-procedures)
4. [Database Operations](#4-database-operations)
5. [Backup and Restore](#5-backup-and-restore)
6. [Logging, Request IDs, and Troubleshooting](#6-logging-request-ids-and-troubleshooting)
7. [Attachment Storage Operations](#7-attachment-storage-operations)
8. [Retention and Maintenance](#8-retention-and-maintenance)
9. [Security and Incident Response](#9-security-and-incident-response)
10. [Production Readiness Checklist](#10-production-readiness-checklist)
11. [Related Repository Documentation](#11-related-repository-documentation)

---

## 1. Deployment Prerequisites

### Verified Application Requirements

| Component | Verified Requirement | Source Reference |
|---|---|---|
| **Backend Container Runtime** | Python 3.12 (`python:3.12-slim` multi-stage Docker image), non-root `appuser` (UID/GID `10001`), port `8000` | `backend/Dockerfile` |
| **Frontend Runtime (Next.js)** | Node.js `>=20.19.0 <21` (`.nvmrc`: `20.19.0`), Next.js `15.5.29`, React `18.2.0` | `frontend/package.json`, `.nvmrc` |
| **Database** | PostgreSQL 16 (`psycopg` v3 driver via `postgresql+psycopg://...`) | `docker-compose.yml`, `backend/requirements.txt` |
| **Persistent Attachment Storage** | Writable POSIX filesystem volume mounted at `UPLOAD_DIR` (`/app/uploads` in Docker), owned by UID/GID `10001` (`0750`), supporting POSIX hard links (`os.link`) | `backend/Dockerfile`, `backend/app/storage_local.py` |
| **External AI Connectivity** | Outbound HTTPS access to Google Gemini Developer API (required for live replies, vision analysis, and profile extraction) | `backend/app/llm_adapter.py` |
| **Database Connectivity** | Private network connectivity from backend container(s) and maintenance jobs to PostgreSQL | `backend/app/database.py` |

### Mandatory vs. Optional Prerequisites

- **Mandatory before first production start:**
  - Strong `APP_SECRET_KEY` (>= 32 characters, >= 8 distinct characters, non-placeholder).
  - Non-default, non-loopback PostgreSQL `DATABASE_URL`.
  - Explicit HTTPS `ALLOWED_ORIGINS` (no wildcards, no `localhost`, no path/query).
  - Valid `LLM_API_KEY` for Google Gemini and verified `LLM_INPUT_COST_PER_1M_TOKENS` / `LLM_OUTPUT_COST_PER_1M_TOKENS` (when `AI_SPENDING_PROTECTION_ENABLED=true`, AI calls fail closed with `503` if token pricing is unconfigured).
  - Persistent volume mounted at `/app/uploads` for `STORAGE_BACKEND=local`.
- **Optional tuning:** Database pool sizing (`DB_POOL_*`), Uvicorn workers (`UVICORN_WORKERS`), rate limits (`RL_*`), AI spend caps (`AI_*`), retention windows (`RETENTION_*`), and `TRUSTED_PROXY_IPS`.

### Secret Management Expectations

- Never commit `.env`, API keys, database passwords, or admin passwords to Git.
- Inject secrets at runtime via your container platform's secret store or an access-restricted environment file (`chmod 600`) outside the image.
- `backend/Dockerfile` builds a read-only runtime (`/opt/venv`, `/app/backend`, `/app/prompts` owned by `root:root`, `go-w`) and intentionally excludes `.env` and local `uploads/`.

### Undecided Infrastructure Decisions

The following choices are **not yet decided or implemented** in this repository and must be finalized by operations before production launch (see `docs/decisions/architecture-decisions.md`):
- Hosting provider and container orchestrator (single VM, managed container service, etc.).
- Reverse proxy / TLS termination layer (required because `APP_ENV=production` enforces `Secure` session cookies and HTTPS `ALLOWED_ORIGINS`).
- Production domains for visitor website, API, and Admin Console.
- Centralized log shipping/aggregation platform and alerting.
- Automated backup scheduler and off-site backup storage.
- Cloud object storage provider (only `STORAGE_BACKEND=local` is implemented today).
- Production frontend containerization / hosting topology (no production frontend Dockerfile or production Docker Compose file exists in this repository).

---

## 2. Environment Configuration Reference

All backend settings are loaded via Pydantic `BaseSettings` (`backend/app/config.py`, case-insensitive). When `APP_ENV=production`, `validate_production_settings()` runs during FastAPI `lifespan` startup and fails fast on insecure values without printing secret values.

### Core Application, Security, and Proxy Settings

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `APP_ENV` | Runtime environment mode | Required | `development` | Set to `production` in prod | In `production`: disables `/docs`, `/redoc`, `/openapi.json` (404); enables `Secure` cookies (`admin_session`, `visitor_session`); requires `Origin`/`Referer` on mutations; enables HSTS on HTTPS requests; enforces fail-fast config validation. |
| `APP_NAME` | Application display name in `/health` | Optional | `AI Sales Consultant` | String | — |
| `APP_SECRET_KEY` | Application secret key | Required (prod) | `replace-me` | In prod: >= 32 chars, >= 8 unique chars, not weak/placeholder | Never use default or placeholder values in production. |
| `ALLOWED_ORIGINS` | Comma-separated CORS and Origin/Referer allowlist | Required (prod) | `http://localhost:3000` | In prod: >= 1 valid `https://` non-loopback origin, no `*`, no path/query/fragment | Never broaden with `*`. CORS allows `GET, POST, PATCH, DELETE, OPTIONS` and headers `Content-Type, Accept, X-Request-ID`, exposing `Retry-After, X-Request-ID`. |
| `TRUSTED_PROXY_IPS` | Comma-separated IPs/CIDRs trusted to supply `X-Forwarded-For` | Optional | `""` (empty) | IPs or CIDRs (e.g., `10.0.0.0/8,172.16.0.0/12`) | **Important behind a reverse proxy:** if unset, rate limiting sees the proxy's IP for all visitors. Never trust public/untrusted peers. |
| `ADMIN_SESSION_TTL_SECONDS` | Admin cookie session lifetime | Optional | `28800` (8h) | Integer seconds | Stored as SHA-256 hash in `admin_sessions`. |
| `VISITOR_SESSION_TTL_SECONDS` | Visitor cookie session lifetime | Optional | `604800` (7d) | Integer seconds | Stored as SHA-256 hash in `visitor_sessions`. |

> **Security headers (automatic, non-configurable):** Every HTTP response receives `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `X-Frame-Options: DENY`. `/api/admin*` and `/api/conversations*` also receive `Cache-Control: no-store`. HTTPS requests in production receive `Strict-Transport-Security: max-age=31536000; includeSubDomains`.

### Database and Connection Pool Settings

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `DATABASE_URL` | SQLAlchemy PostgreSQL connection string | Required (prod) | `postgresql+psycopg://app:app@localhost:5432/ai_sales` | In prod: `postgresql...` scheme, non-loopback host, not default `app:app` | Use a dedicated least-privilege PostgreSQL user and strong password. |
| `DB_POOL_SIZE` | Persistent connections per Uvicorn worker | Optional | `5` | Integer `1`–`100` | Total DB connections scale with `UVICORN_WORKERS * (DB_POOL_SIZE + DB_MAX_OVERFLOW)`. Size below PostgreSQL `max_connections`. |
| `DB_MAX_OVERFLOW` | Burst connections above `DB_POOL_SIZE` per worker | Optional | `10` | Integer `0`–`200` | With 2 workers and defaults: up to `2 * (5 + 10) = 30` connections. |
| `DB_POOL_TIMEOUT_SECONDS` | Seconds to wait for a free pooled connection | Optional | `30` | Integer `5`–`120` | — |
| `DB_POOL_RECYCLE_SECONDS` | Recycle pooled connections after N seconds | Optional | `1800` | Integer `60`–`86400` | Prevents stale TCP connections through firewalls/proxies. |
| `DB_POOL_PRE_PING` | Verify connection health before checkout | Optional | `true` | Boolean | Keep `true` in production for resilient DB reconnects. |

### Observability and Request IDs

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `LOG_LEVEL` | Minimum log severity for app and Uvicorn | Optional | `INFO` | `DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL` | Invalid values fail startup validation clearly. Avoid `DEBUG` in production unless actively diagnosing. |
| `LOG_FORMAT` | Structured log output format (stdout) | Optional | `json` (prod) / `text` (dev) | `json`, `text` | Explicit env override works in either environment. Invalid values fail validation. |

> **Request IDs (automatic, non-configurable):** `RequestIDMiddleware` reads incoming `X-Request-ID`, accepts it only if it strictly matches `^[A-Za-z0-9._-]{1,64}$`, otherwise generates a 32-char lowercase hex UUID (`uuid4().hex`), echoes `X-Request-ID` on every HTTP response (including unhandled `500`s), and attaches `request_id` automatically to structured logs.

### Attachment Storage Settings

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `STORAGE_BACKEND` | Attachment storage adapter selector | Optional | `local` | `local` only in this phase | Any other value (e.g., `s3`, `r2`, `gcs`) fails fast at config/startup with no fallback. |
| `UPLOAD_DIR` | Root directory for local attachment storage | Optional | `<repo>/uploads` (`/app/uploads` in Docker) | Filesystem path | Must be backed by a persistent volume in Docker; owned by `appuser` (`10001:10001`). |
| `MAX_UPLOAD_BYTES` | Maximum attachment upload size | Optional | `5242880` (5 MB) | Integer bytes | Enforced during chunked upload before magic-byte check. |

### AI Provider, Spending Protection, and Turn Controls

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `LLM_PROVIDER` | Hosted model provider identifier | Optional | `google` | String (`google`) | — |
| `LLM_MODEL` | Gemini model name | Optional | `gemini-3.1-flash-lite` | String | Keep configurable per ADR-007. |
| `LLM_API_KEY` | Google Gemini Developer API key | Required (for AI, unless DB credential stored) | `""` | Secret string | Environment fallback when no encrypted DB credential is active. If neither DB nor env key is configured, visitor messages fail with `503`. |
| `AI_CREDENTIALS_ENCRYPTION_KEY` | Dedicated Fernet encryption key for DB-stored AI provider credentials (`ai_provider_credentials`) | Optional (required to store/decrypt DB credentials) | `""` | 32-byte URL-safe base64 Fernet key | **Never reuse `APP_SECRET_KEY`.** Generate via `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Store only in your production secret manager and back up securely out-of-band. If unset/empty, existing environment-based `LLM_API_KEY` deployments continue operating unchanged (plaintext is never stored). A malformed non-empty key fails configuration/startup validation clearly without exposing the key. |
| `LLM_BASE_URL` | Optional provider base URL override | Optional | `""` | URL string | Leave blank for standard Google Gemini API. |
| `LLM_TEMPERATURE` | Generation temperature | Optional | `0.2` | Float | — |
| `LLM_TIMEOUT_SECONDS` | Per-call LLM HTTP timeout | Optional | `30` | Integer `5`–`120` | Directly affects worst-case turn duration and `MESSAGE_PROCESSING_LEASE_SECONDS` floor. |
| `LLM_PROMPT_STYLE` | File-based fallback prompt preset | Optional | `human` | `human`, `classic` | Used whenever no published DB prompt is active or DB prompt lookup fails. |
| `AI_SPENDING_PROTECTION_ENABLED` | Enforce daily/monthly USD caps and pricing check | Optional | `true` | Boolean | Keep `true` in production. |
| `LLM_INPUT_COST_PER_1M_TOKENS` | Input token price (USD / 1M tokens) | Required (when protection enabled) | `None` | Positive float | **Fail-closed:** leaving blank (and unset in Admin UI `app_settings`) causes AI calls to return `503`. |
| `LLM_OUTPUT_COST_PER_1M_TOKENS` | Output token price (USD / 1M tokens) | Required (when protection enabled) | `None` | Positive float | Must match your active Gemini billing tier. |
| `AI_DAILY_SPEND_CAP_USD` | Daily AI spend limit (USD) | Optional | `5.0` | Float | Can also be overridden in Admin Console (`app_settings`). |
| `AI_MONTHLY_SPEND_CAP_USD` | Monthly AI spend limit (USD) | Optional | `50.0` | Float | Can also be overridden in Admin Console (`app_settings`). |
| `AI_MAX_CALLS_PER_SESSION_PER_DAY` | Max AI provider calls per visitor session/day | Optional | `40` | Integer | — |
| `AI_MAX_PROVIDER_CALLS_PER_MESSAGE` | Max provider calls per visitor message | Optional | `4` | Integer | — |
| `AI_MAX_SALES_CONTEXT_CHARS` | Truncation bound for sales context prompt | Optional | `6000` | Integer | — |
| `AI_MAX_OUTPUT_TOKENS_TEXT` / `_VISION` / `_EXTRACT` | Output token caps per task | Optional | `400` / `600` / `500` | Integer | — |
| `AI_RESERVATION_LEASE_SECONDS` | Budget reservation lease TTL | Optional | `120` | Integer | — |
| `MESSAGE_PROCESSING_LEASE_SECONDS` | Turn processing lease duration | Optional | `120` | Integer `30`–`600` | Automatically floored at worst-case turn duration (`_worst_case_processing_seconds()`). |

### Rate Limiting and Retention Settings

| Variable | Purpose | Req/Opt | Default | Validation / Allowed Values | Operational Warning |
|---|---|---|---|---|---|
| `RATE_LIMIT_ENABLED` | Toggle DB-backed rate limiting | Optional | `true` | Boolean | Keep `true` in production. Individual limits: `RL_CONV_CREATE_IP_LIMIT` (20/600s), `RL_MESSAGE_SESSION_LIMIT` (20/600s), `RL_MESSAGE_IP_LIMIT` (40/600s), `RL_ATTACHMENT_SESSION_LIMIT` (10/600s), `RL_ATTACHMENT_IP_LIMIT` (20/600s), `RL_HANDOFF_SESSION_LIMIT` (5/600s), `RL_HANDOFF_IP_LIMIT` (15/600s), `RL_SESSION_AUTH_LIMIT` (10/600s), `RL_ADMIN_LOGIN_IP_LIMIT` (10/900s). |
| `PRIVACY_POLICY_VERSION` | Active consent policy version label | Optional | `privacy_policy_v1` | String | — |
| `RETENTION_ORPHAN_UPLOAD_HOURS` | Age before unlinked DB attachment rows are purged | Optional | `24` | Integer hours | Applies to DB rows with `message_id IS NULL`. |
| `RETENTION_EXPIRED_SESSION_DAYS` | Age after expiry/revocation to purge sessions | Optional | `30` | Integer days | Applies to `visitor_sessions` and `admin_sessions`. |
| `RETENTION_INACTIVE_CONVERSATION_DAYS` | Age to purge inactive conversations without leads/handoffs/open privacy requests | Optional | `180` | Integer days | — |

### Uvicorn Container Runtime Settings (`backend/Dockerfile`)

| Variable | Purpose | Req/Opt | Default | Operational Warning |
|---|---|---|---|---|
| `UVICORN_HOST` | Bind address inside container | Optional | `0.0.0.0` | Expose only behind a TLS reverse proxy, not directly to the public internet. |
| `UVICORN_PORT` | Listen port inside container | Optional | `8000` | Must match `HEALTHCHECK` (`http://127.0.0.1:8000/ready`) if left unchanged. |
| `UVICORN_WORKERS` | Uvicorn worker process count | Optional | `2` | Each worker maintains its own DB pool (`DB_POOL_SIZE + DB_MAX_OVERFLOW`) and shares the same `/app/uploads` volume inside the single container. |
| `UVICORN_TIMEOUT_GRACEFUL_SHUTDOWN` | Seconds to drain in-flight requests on `SIGTERM` | Optional | `30` | Increase if long vision turns require additional drain time. |

---

## 3. Build and Start Procedures

> [!NOTE]
> `docker-compose.yml` in this repository is for **local development PostgreSQL only** (uses `app:app` credentials and binds `5432:5432`). It is **not** production-ready, and no production Compose file exists in this repository.

### 1. Build the Backend Production Docker Image

Build from the **repository root** so `prompts/human.md` and `prompts/classic.md` are copied into `/app/prompts`:

```bash
docker build -f backend/Dockerfile -t ai-sales-backend:<release-tag> .
```

### 2. Prepare Runtime Environment Variables Securely

Create a restricted runtime env file (for example `/etc/ai-sales/backend.env`, `chmod 600`) or inject via your orchestrator's secret store using placeholders like:

```bash
APP_ENV=production
APP_SECRET_KEY=<32+-char-high-entropy-secret>
DATABASE_URL=postgresql+psycopg://<db_user>:<db_password>@<db_host>:5432/<db_name>
ALLOWED_ORIGINS=https://<public-site-domain>,https://<admin-domain>
TRUSTED_PROXY_IPS=<reverse-proxy-ip-or-cidr>
STORAGE_BACKEND=local
UPLOAD_DIR=/app/uploads
LOG_LEVEL=INFO
LOG_FORMAT=json
LLM_PROVIDER=google
LLM_MODEL=gemini-3.1-flash-lite
LLM_API_KEY=<gemini-api-key>
AI_SPENDING_PROTECTION_ENABLED=true
LLM_INPUT_COST_PER_1M_TOKENS=<verified-usd-rate>
LLM_OUTPUT_COST_PER_1M_TOKENS=<verified-usd-rate>
```

### 3. Prepare a Persistent Upload Volume

Create a dedicated persistent volume or host directory owned by UID/GID `10001` (`appuser`) with mode `0750`:

```bash
# Example using a named Docker volume:
docker volume create ai_sales_uploads

# Or using a host directory (verify UID/GID 10001 matches backend/Dockerfile):
sudo mkdir -p /var/lib/ai-sales/uploads
sudo chown 10001:10001 /var/lib/ai-sales/uploads
sudo chmod 0750 /var/lib/ai-sales/uploads
```

### 4. Run Database Migrations Safely Before Application Rollout

Always back up PostgreSQL first (see [Section 5](#5-backup-and-restore)), run `--dry-run` to inspect pending changes, and then apply migrations using the newly built image **before** starting the new application container:

```bash
# 1. Inspect pending migrations and checksums (read-only):
docker run --rm --env-file /etc/ai-sales/backend.env \
  ai-sales-backend:<release-tag> \
  python run_migrations.py --dry-run

# 2. Apply pending migrations:
docker run --rm --env-file /etc/ai-sales/backend.env \
  ai-sales-backend:<release-tag> \
  python run_migrations.py
```

### 5. Create the Initial Admin Account Securely

Run `create_admin.py` interactively (with `-it`) and **omit `--password`** so the password is entered via `getpass` (minimum 10 characters) and never appears in shell history or process listings:

```bash
docker run --rm -it --env-file /etc/ai-sales/backend.env \
  ai-sales-backend:<release-tag> \
  python create_admin.py --email admin@<agency-domain> --name "<Admin Name>" --role admin
```

> Note: Running `create_admin.py` again with an existing email updates that account's name, role, password hash, and `is_active=True`.

### 6. Start the Backend Container

Bind port `8000` to localhost or your private network (behind your TLS reverse proxy) and mount the persistent uploads volume:

```bash
docker run -d \
  --name ai-sales-backend \
  --restart unless-stopped \
  --env-file /etc/ai-sales/backend.env \
  -p 127.0.0.1:8000:8000 \
  -v ai_sales_uploads:/app/uploads \
  ai-sales-backend:<release-tag>
```

### 7. Check Container Health, Readiness, and Logs

```bash
# Docker HEALTHCHECK status (queries http://127.0.0.1:8000/ready every 30s):
docker inspect --format='{{.State.Health.Status}}' ai-sales-backend

# Application liveness (always 200 if process responds; includes database_connected):
curl -i http://127.0.0.1:8000/health

# Application readiness (200 when DB SELECT 1 succeeds, 503 when DB is unavailable):
curl -i http://127.0.0.1:8000/ready

# Inspect structured JSON stdout logs:
docker logs --tail 100 -f ai-sales-backend
```

---

## 4. Database Operations

### PostgreSQL Target and Migration Runner (`backend/run_migrations.py`)

- **Target version:** PostgreSQL 16.
- **Migration files:** 19 ordered SQL files in `backend/migrations/` (`001` through `019`), applied in filename order.
- **Ledger table:** `schema_migrations (filename TEXT PRIMARY KEY, checksum_sha256 TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`.
- **Advisory locking:** Acquires PostgreSQL session-level advisory lock `7184920351624839` (`pg_advisory_lock`) before inspecting or applying migrations, preventing concurrent migration races across deploy jobs.
- **Checksum verification:** Computes SHA-256 of every SQL file and compares against `schema_migrations` for already-applied migrations. Any mismatch aborts with exit code `1` before applying pending migrations. Never edit an already-applied migration file.
- **Atomicity:** Each pending migration SQL and its `schema_migrations` insert run inside a single transaction; any SQL error rolls back that migration cleanly.

### Verified CLI Commands

```bash
# Inspect status and checksums without modifying the database:
python run_migrations.py --dry-run

# Apply all pending migrations:
python run_migrations.py

# Adopt a COMPLETE pre-ledger database (verifies exact BASELINE_SIGNATURES first):
python run_migrations.py --baseline-existing --dry-run
python run_migrations.py --baseline-existing
```

> [!WARNING]
> **Never baseline an unknown or partially migrated schema blindly.** `--baseline-existing` checks `BASELINE_SIGNATURES` (exact tables, columns, and indexes for migrations `001`–`019`) and refuses to baseline if any expected object is missing or if `schema_migrations` already exists. Always run `--baseline-existing --dry-run` first and take a full database backup before any migration operation.

### Operational Notes on Migrations 014–019

| Migration | Schema / Data Effect | Operational Considerations |
|---|---|---|
| `014_create_prompt_versions.sql` | Creates `prompt_versions` table and seeds `seed-human-v1` and `seed-classic-v1` as unverified `draft` rows (`test_passed = FALSE`). | Safe online; does not activate a DB prompt or change runtime fallback behavior. |
| `015_enforce_single_published_prompt.sql` | Archives duplicate `status='published'` rows per `style_key` (retaining `active_prompt_version_id` or newest) and creates partial unique index `uq_prompt_versions_one_published_per_style`. | Brief write lock on `prompt_versions` (small table). |
| `016_add_admin_must_change_password.sql` | Adds `must_change_password BOOLEAN NOT NULL DEFAULT FALSE` to `admin_users`. | Metadata-only default in PostgreSQL 16; acquires brief `ACCESS EXCLUSIVE` lock on `admin_users`. |
| `017_add_message_turn_processing_state.sql` | Adds 4 columns (`reply_to_message_id` with self-FK, `processing_status VARCHAR(16) NOT NULL DEFAULT 'completed'`, `processing_lease_expires_at`, `processing_lease_token`) and creates 2 partial indexes (`uq_messages_reply_to_message_id`, `ix_messages_processing_status_lease`) inside the migration transaction. | **Locking warning:** `ALTER TABLE messages` acquires an `ACCESS EXCLUSIVE` lock, and `CREATE [UNIQUE] INDEX` (non-`CONCURRENTLY`, because it runs inside a transaction) acquires a `SHARE` lock that blocks concurrent `INSERT`/`UPDATE`/`DELETE` on `messages` until index creation completes. Schedule a brief maintenance window when applying `017` to a database with a large `messages` table. |
| `018_add_ai_config_and_conversation_caps.sql` | Creates the `ai_provider_credentials` table for Fernet-encrypted runtime AI provider API keys (`provider`, `encrypted_api_key`, `key_version`, `last_tested_at`, `last_test_status`, `updated_by`, `updated_at`). | Safe online (creates a new table with no locks on existing traffic tables). Requires `AI_CREDENTIALS_ENCRYPTION_KEY` to encrypt/decrypt stored credentials; existing environment-based `LLM_API_KEY` deployments continue operating unchanged when no DB row exists. |
| `019_add_ai_usage_conversation_index.sql` | Creates partial composite index `idx_ai_usage_logs_conversation_status` on `ai_usage_logs(conversation_id, status) WHERE conversation_id IS NOT NULL` for efficient per-conversation spending lookups. | Non-`CONCURRENTLY` `CREATE INDEX` inside the migration transaction acquires a `SHARE` lock on `ai_usage_logs` while building the index (brief on typical tables; schedule during low traffic if `ai_usage_logs` is large). Seeds no `app_settings` rows, preserving existing runtime/env defaults. |

### `AI_CREDENTIALS_ENCRYPTION_KEY` Generation, Backup, and Rotation

- **Generate securely (never reuse `APP_SECRET_KEY`):**
  ```bash
  python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
  ```
- **Production storage & backup:** Store `AI_CREDENTIALS_ENCRYPTION_KEY` exclusively in your production secret manager (never in Git, container images, or PostgreSQL). Back it up securely in an encrypted off-site vault alongside your secret-recovery procedure—losing this key renders rows in `ai_provider_credentials` undecryptable (the backend will log `ai_credential_decryption_failed` and fall back to environment `LLM_API_KEY` if set).
- **Key rotation:** Because `ai_provider_credentials` currently stores single-key Fernet ciphertexts (`key_version='v1'`), rotating `AI_CREDENTIALS_ENCRYPTION_KEY` requires updating the env secret and re-encrypting/re-saving the Gemini API key (with `LLM_API_KEY` set temporarily as a fallback during the cutover so live traffic is uninterrupted).
- **Behavior when missing:** If `AI_CREDENTIALS_ENCRYPTION_KEY` is unset, saving encrypted DB credentials fails closed (plaintext is never written), while existing environment-based `LLM_API_KEY` operation continues unaffected.

### Restoration & Rollback Considerations

- Migrations are forward-only in `run_migrations.py` (no automated down-migration runner exists). Several SQL files include commented manual rollback references, but dropping columns/tables destroys data written after the upgrade.
- Always take a verified PostgreSQL backup before migrating so you can restore the database snapshot if a migration causes an unrecoverable failure.

---

## 5. Backup and Restore

### What Must Be Backed Up

1. **PostgreSQL database** — All conversations, messages, leads, profiles, service catalog, knowledge base, prompt versions, admin/visitor sessions, consent records, privacy requests, audit logs, and `storage_deletion_jobs`.
2. **Persistent attachment storage (`UPLOAD_DIR`)** — All binary attachment files stored under `/app/uploads` (`STORAGE_BACKEND=local`).
3. **Configuration and secrets** — Managed externally in a secure secret store (never stored in Git or inside container images).

> [!IMPORTANT]
> **Coordinate database and attachment backups.** Attachment metadata (`message_attachments.storage_key`) lives in PostgreSQL while file bytes live in `UPLOAD_DIR`. Take backups as close together in time as possible (or during a quiet/maintenance window) so restored database rows match stored files.

### Status of Backup Tooling

- **Verified:** PostgreSQL 16 and local filesystem volume paths are verified.
- **Operational recommendation:** Schedule automated daily PostgreSQL dumps (plus WAL archiving / managed PITR if your database host supports it) and synchronized attachment volume snapshots, with off-site encrypted storage and periodic restore drills.
- **Not implemented or tested automatically:** This repository does **not** include backup scripts, cloud backup integrations, retention schedules for backups, or automated restore tests.

### Example PostgreSQL Backup and Restore Commands (Placeholders)

> [!CAUTION]
> **Never pass database passwords on the command line** (for example, inside `--dbname="postgresql://user:password@..."` or shell arguments). Passwords in command-line arguments can leak into shell history, process listings (`ps`), terminal logs, Git commits, or container image layers.

For **interactive operator runs**, pass connection flags without a password so PostgreSQL prompts securely (add `-W` / `--password` to always force an interactive prompt). For **non-interactive scheduled runs**, store credentials in a dedicated `PGPASSFILE` (or `~/.pgpass`) restricted to mode `0600` (`hostname:port:database:username:password`), rather than exporting passwords in command arguments:

```bash
# Optional: prepare a restricted password file for non-interactive backups (mode 0600 required by libpq):
# Format: <db_host>:5432:<db_name>:<db_user>:<db_password>
chmod 600 /etc/ai-sales/pgpass

# Interactive PostgreSQL backup (prompts for password; custom format, compressed):
pg_dump --format=custom --no-owner --no-acl \
  --host=<db_host> --port=5432 --username=<db_user> --dbname=<db_name> \
  --password \
  --file="/backups/ai_sales_$(date -u +%Y%m%dT%H%M%SZ).dump"

# Non-interactive PostgreSQL backup using a 0600 PGPASSFILE:
PGPASSFILE=/etc/ai-sales/pgpass pg_dump --format=custom --no-owner --no-acl \
  --host=<db_host> --port=5432 --username=<db_user> --dbname=<db_name> \
  --no-password \
  --file="/backups/ai_sales_$(date -u +%Y%m%dT%H%M%SZ).dump"

# Attachment storage archive (run alongside DB dump):
tar -czf "/backups/ai_sales_uploads_$(date -u +%Y%m%dT%H%M%SZ).tar.gz" \
  -C /var/lib/ai-sales uploads

# Interactive PostgreSQL restore into a clean target database (destructive on existing objects; prompts for password):
pg_restore --clean --if-exists --no-owner --no-acl \
  --host=<db_host> --port=5432 --username=<db_user> --dbname=<target_db_name> \
  --password \
  /backups/ai_sales_<timestamp>.dump

# Non-interactive PostgreSQL restore using a 0600 PGPASSFILE:
PGPASSFILE=/etc/ai-sales/pgpass pg_restore --clean --if-exists --no-owner --no-acl \
  --host=<db_host> --port=5432 --username=<db_user> --dbname=<target_db_name> \
  --no-password \
  /backups/ai_sales_<timestamp>.dump

# Restore attachment storage preserving ownership (UID/GID 10001):
tar -xzf /backups/ai_sales_uploads_<timestamp>.tar.gz -C /var/lib/ai-sales
sudo chown -R 10001:10001 /var/lib/ai-sales/uploads
```

Always test restores into an isolated staging/test database before relying on a backup procedure.

---

## 6. Logging, Request IDs, and Troubleshooting

### Structured Logging Configuration (`backend/app/logging_config.py`)

- **Output:** Standard output (`stdout`) only; no file-based logging or log rotation inside the container. Both application loggers and Uvicorn loggers (`uvicorn`, `uvicorn.error`, `uvicorn.access`) emit through one managed stdout handler without duplicate entries.
- **Format:** `LOG_FORMAT=json` (production default) emits single-line UTC ISO-8601 JSON objects; `LOG_FORMAT=text` (development default) emits readable single-line text.
- **Level:** Controlled by `LOG_LEVEL` (`DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`; default `INFO`).
- **Centralized logging platform:** Not implemented in this repository; configure your container host or log shipper to collect Docker `stdout`.

### Request ID Propagation (`backend/app/request_context.py`, `backend/app/request_id_middleware.py`)

- Every HTTP request receives a validated `X-Request-ID` (`^[A-Za-z0-9._-]{1,64}$`, or a server-generated 32-char lowercase hex UUID when missing/invalid).
- `X-Request-ID` is returned on **every** HTTP response—including `2xx`, `4xx`, `503` DB errors, and unhandled `500` responses—and exposed to approved CORS origins via `Access-Control-Expose-Headers`.
- Every log record emitted during a request automatically includes `request_id`.
- Every HTTP request emits exactly one application-level `http_request` completion event containing `request_id`, `http_method`, `http_path` (excluding query strings), `status_code`, `duration_ms` (monotonic `perf_counter()`), and `error_type` on unhandled exceptions.

### Correlating a Failed Request in Logs

Ask the user/client or inspect the browser Network tab / proxy log for the `X-Request-ID` response header, then filter container logs:

```bash
# Find all log lines for a specific request ID:
docker logs ai-sales-backend 2>&1 | grep '"request_id":"<request-id>"'

# Filter all 5xx http_request completion events using jq (if installed on host):
docker logs --since 1h ai-sales-backend 2>&1 \
  | jq -R 'fromjson? | select(.event == "http_request" and .status_code >= 500)'

# Filter specific operational error events:
docker logs --since 1h ai-sales-backend 2>&1 \
  | jq -R 'fromjson? | select(.event == "database_unavailable" or .event == "llm_provider_error" or .event == "attachment_storage_failed" or .event == "attachment_commit_uncertain_file_retained")'
```

### Sensitive Data Safeguards

Structured logs enforce a strict `SAFE_EXTRA_FIELDS` allowlist, scalar-only serialization, control-character/newline stripping, and inline redaction of URL credentials (`scheme://...@host`) and `Bearer` tokens. The following must **never** be logged: visitor conversation text, prompt content, cookies/session IDs, `Authorization` headers, API keys, database URLs/passwords, uploaded image bytes, or personal data.

### Common Error Events and Safe Diagnostics

| Symptom / Event | Likely Cause | Safe Diagnostic Steps |
|---|---|---|
| `GET /ready` returns `503`; event `database_unavailable` | PostgreSQL unreachable, credentials invalid, or pool exhausted | Check PostgreSQL reachability, `DATABASE_URL` host/port, DB connection count vs `UVICORN_WORKERS * (DB_POOL_SIZE + DB_MAX_OVERFLOW)`. |
| `503` on `/api/conversations/.../messages`; event `llm_configuration_error` | Missing/invalid `LLM_API_KEY` or provider config | Verify `LLM_API_KEY` is injected in container env (do not print value). |
| `503` on visitor messages without `llm_configuration_error` | AI spending paused, budget cap hit, or `LLM_INPUT_COST_PER_1M_TOKENS` / `LLM_OUTPUT_COST_PER_1M_TOKENS` unconfigured | Check Admin Console spending controls and verify token pricing env vars or `app_settings` rows. |
| Event `llm_provider_error` or `llm_repeated_reply` | Upstream Gemini API error, timeout, or repeated reply | Check outbound HTTPS connectivity to Gemini and `LLM_TIMEOUT_SECONDS`. |
| Event `prompt_fallback_unconfigured` / `prompt_fallback_ineligible` / `prompt_fallback_db_error` | No published DB prompt active or DB lookup error; falling back to `prompts/<LLM_PROMPT_STYLE>.md` | Review prompt status in Admin Console (`/admin`) or verify DB connectivity. |
| Event `attachment_storage_failed` | Local disk full, permissions error on `/app/uploads`, or invalid storage key | Check disk space (`df -h`), mount ownership (`10001:10001`), and write permissions on `/app/uploads`. |
| Event `attachment_commit_uncertain_file_retained` | DB `COMMIT` raised an exception after file write; file retained to prevent data loss | Check DB health for the `request_id`; see [Section 7](#7-attachment-storage-operations). |

---

## 7. Attachment Storage Operations

### Current Storage Architecture (`backend/app/storage*.py`)

- **Supported provider:** `STORAGE_BACKEND=local` is the **only** implemented backend in this phase.
- **Volume & permissions:** Mount a persistent volume at `/app/uploads` (`UPLOAD_DIR`), owned by `appuser:appuser` (UID/GID `10001`) with directory mode `0750`. Stored files are created with mode `0640`.
- **Atomic writes & security:** `LocalFileStorage` validates relative keys strictly (blocking `..`, absolute paths, hidden segments, control characters, and symlinks), writes to a temporary file in the same directory with `fsync()`, and publishes atomically via `os.link()` so partially written files are never exposed and existing storage keys are never overwritten. Temporary files are cleaned up on failure.
- **Deletions & retries:** Conversation, privacy, and retention deletions enqueue durable rows in `storage_deletion_jobs` inside the DB transaction, then execute `delete_image()` idempotently. Failed physical deletions remain `status='pending'` with `attempt_count` and `last_error` for retry on subsequent retention runs.

### Uncertain Upload Commit Behavior

During `POST /api/conversations/{conversation_id}/attachments`:
1. Pre-commit failures (`db.add()` / `db.flush()`) safely roll back and attempt best-effort file deletion because no commit was attempted.
2. **Commit failures (`db.commit()` raising an exception, e.g., connection drop after server-side commit):** The backend attempts a guarded `db.rollback()`, **retains the uploaded file on disk**, emits warning event `attachment_commit_uncertain_file_retained`, and returns an error (`503` for DB outage).

**Why the file is retained:** If PostgreSQL committed the `message_attachments` row before the connection dropped, immediately deleting the file would cause permanent data loss (a committed DB record pointing to a missing file).

> [!WARNING]
> **Known limitation — no automatic disk-vs-DB orphan sweep:** An ambiguous commit that actually aborted on PostgreSQL can leave an unreferenced file on disk in `UPLOAD_DIR`. The current retention process (`run_retention.py`) cleans up **DB-tracked** unlinked attachments (`message_attachments.message_id IS NULL`), **not** untracked files on disk. Do not delete files manually from `UPLOAD_DIR` without first verifying that no `message_attachments` row references that `storage_key`.

### Single-Instance vs. Multi-Replica Constraint

> [!CAUTION]
> **Multi-replica deployment is NOT currently safe with independent local filesystems.** Running multiple backend containers with separate `/app/uploads` volumes will cause `404`/`503` attachment-not-found errors when a visitor or admin request hits a different replica than the one that handled the upload. Run a **single backend container** (which may use multiple `UVICORN_WORKERS` sharing the same `/app/uploads` mount) until a shared filesystem or cloud object-storage adapter is implemented in a future phase.

---

## 8. Retention and Maintenance

### Standalone Retention CLI (`backend/run_retention.py`)

`run_retention.py` executes `app.retention.run_retention_cleanup()` under a dedicated pinned PostgreSQL session advisory lock (`RETENTION_ADVISORY_LOCK_KEY = 7184920351624840`, distinct from the migration lock) and writes a `retention.run.cli` audit log entry.

### Verified CLI Syntax and Exit Codes

```bash
# Dry-run (DEFAULT — simulates cleanup, deletes nothing):
docker run --rm --env-file /etc/ai-sales/backend.env \
  -v ai_sales_uploads:/app/uploads \
  ai-sales-backend:<release-tag> \
  python run_retention.py

# Explicit dry-run:
python run_retention.py --dry-run

# Execute bounded cleanup (default --batch-size 100, allowed 1–1000):
docker run --rm --env-file /etc/ai-sales/backend.env \
  -v ai_sales_uploads:/app/uploads \
  ai-sales-backend:<release-tag> \
  python run_retention.py --execute --batch-size 100
```

| Exit Code | Meaning |
|---|---|
| `0` | Success (prints JSON summary to stdout) |
| `1` | Runtime or database execution error |
| `2` | Invalid CLI arguments (e.g., `--dry-run` with `--execute`, invalid `--batch-size`) or invalid configuration |
| `3` | Lock contention — another retention run already holds the PostgreSQL advisory lock (exits safely without changes) |

> **Important:** Always mount the same `/app/uploads` volume when running `run_retention.py --execute` so `process_storage_deletion_jobs()` can physically delete queued attachment files.

### What Retention Deletes vs. Preserves

- **Deletes (in bounded batches per stage):**
  1. Unlinked `message_attachments` rows (`message_id IS NULL`) older than `RETENTION_ORPHAN_UPLOAD_HOURS` (default `24` hours), enqueuing their `storage_key`s in `storage_deletion_jobs`.
  2. Expired or revoked `visitor_sessions` older than `RETENTION_EXPIRED_SESSION_DAYS` (default `30` days).
  3. Expired or revoked `admin_sessions` older than `RETENTION_EXPIRED_SESSION_DAYS` (default `30` days).
  4. Inactive `conversations` older than `RETENTION_INACTIVE_CONVERSATION_DAYS` (default `180` days) that have **no** active sales record (leads/handoffs) and **no** open privacy request.
  5. Pending physical file deletions in `storage_deletion_jobs` (including retries of prior failures).
- **Does NOT delete:**
  - Conversations with active leads, handoffs, or open privacy requests.
  - `audit_logs` or `ai_usage_logs`.
  - Untracked files on disk in `UPLOAD_DIR` that have no `message_attachments` or `storage_deletion_jobs` row.

### Recommended Maintenance Schedule (Not Automated in Repo)

No cron job or scheduler is configured in this repository. As an operational recommendation:
- Run `python run_retention.py --dry-run` before enabling scheduled execution and verify counts.
- Schedule `python run_retention.py --execute --batch-size 100` once daily during off-peak hours via your host cron or container scheduler, alerting on exit codes `1` or `2` (exit code `3` indicates safe overlap skip).

---

## 9. Security and Incident Response

> [!NOTE]
> No automated incident-response tooling exists in this repository. The procedures below are manual operator steps using verified application features and standard container/database tools.

### Suspected Credential Exposure
1. Immediately rotate the exposed credential (`LLM_API_KEY`, `APP_SECRET_KEY`, or `DATABASE_URL` password) at the upstream provider / PostgreSQL.
2. Update the runtime secret store / env file and restart the backend container.
3. If `APP_SECRET_KEY` or admin credentials may be compromised, revoke active sessions in `admin_sessions` and reset affected admin passwords via `create_admin.py` or the Admin Console.
4. Inspect `audit_logs` and structured logs (`http_request`, admin actions) for unauthorized activity.

### Unauthorized Admin Access
1. Deactivate the compromised account or reset its password (Admin Console or `create_admin.py`), and revoke its rows in `admin_sessions`.
2. Review `audit_logs` for unauthorized changes to `service_catalog`, `knowledge_documents`, `prompt_versions`, `app_settings`, or privacy/conversation deletions.
3. Verify `ALLOWED_ORIGINS` and `TRUSTED_PROXY_IPS` have not been altered and that admin rate limiting (`RL_ADMIN_LOGIN_IP_LIMIT`) is enabled.

### Database Connectivity Failure
1. Verify `GET /ready` (`503`) and check logs for `database_unavailable` events.
2. Check PostgreSQL service health, disk space, network routing/firewall, and active connection count against `max_connections`.
3. Confirm `DATABASE_URL` credentials and TLS parameters. Once PostgreSQL recovers, `DB_POOL_PRE_PING=true` allows workers to reconnect cleanly without requiring a container restart (restart if connections remain stuck).

### Gemini API Unavailability
1. Check logs for `llm_provider_error` or `llm_configuration_error`.
2. Confirm outbound HTTPS reachability to Google Gemini API and check Google Gemini status.
3. Visitor messages remain safely persisted in PostgreSQL (`503` response advises callback/retry); visitors can still submit handoff/callback requests.

### AI Budget Exhaustion
1. When `AI_DAILY_SPEND_CAP_USD` or `AI_MONTHLY_SPEND_CAP_USD` is reached (or AI is paused), visitor chat returns `503` while saving messages.
2. Review usage in Admin Console (`/admin`) to distinguish legitimate traffic spikes from abuse.
3. If legitimate, adjust caps or unpause AI in Admin Console (`app_settings`); if abusive, verify `TRUSTED_PROXY_IPS` and tighten `RL_MESSAGE_*` rate limits.

### Upload Storage Exhaustion
1. Check volume usage (`df -h`) and logs for `attachment_storage_failed`.
2. Run `python run_retention.py --dry-run`, then `--execute` to clear expired unlinked attachments and pending `storage_deletion_jobs`.
3. Expand the persistent volume before manually removing any files. **Never** delete files in `/app/uploads` manually without first backing up and verifying no `message_attachments` row references them.

### Failed Migrations
1. `run_migrations.py` rolls back the failing migration transaction automatically and exits non-zero; do **not** start the new application image if migrations failed.
2. Inspect `stderr` (never leaks DB credentials) and run `python run_migrations.py --dry-run` to confirm ledger state.
3. If a `ChecksumMismatchError` occurs, investigate why an already-applied migration file changed—never force-overwrite `schema_migrations` without a verified DBA review and fresh backup.

### Failed Attachment Deletion Jobs
1. Inspect pending jobs via Admin Console retention summary (`pending_storage_deletions`) or query `storage_deletion_jobs WHERE status = 'pending'` (`attempt_count`, `last_error`).
2. Resolve the underlying filesystem permission or mount issue on `/app/uploads`.
3. Retry via Admin Console retention trigger or `python run_retention.py --execute --batch-size 100`.

### Unhealthy Backend Container
1. Check `docker inspect --format='{{json .State.Health}}' ai-sales-backend` and `docker logs --tail 200 ai-sales-backend`.
2. Verify `/ready` fails because of DB connectivity vs. process crash/startup validation error (`Invalid production configuration` or `Unsupported STORAGE_BACKEND`).
3. Fix configuration/DB dependency and restart the container.

### Application Rollback vs. Database Rollback
- **Application rollback:** Stop the failing container and start the previous known-good image tag (`ai-sales-backend:<previous-tag>`) with the same `/app/uploads` volume and env file. Verify `GET /ready` returns `200`.
- **Database rollback:** Application rollback does **not** roll back PostgreSQL schema migrations. Only roll back the application to a version compatible with the current schema. If a schema change is incompatible with the previous image, restore the pre-migration PostgreSQL backup (and coordinated upload backup) during a maintenance window—note that restoring a backup loses data written after the backup timestamp.

---

## 10. Production Readiness Checklist

Complete and sign off every item before the first real production deployment. Items marked **[Pending External Decision]** depend on hosting/infrastructure choices outside this repository.

- [ ] **Production secrets:** Strong `APP_SECRET_KEY` (>= 32 chars, >= 8 unique chars), dedicated PostgreSQL credentials, and `LLM_API_KEY` stored in an external secret manager (never in Git).
- [ ] **Gemini API & token pricing:** `LLM_API_KEY` verified; `LLM_INPUT_COST_PER_1M_TOKENS` and `LLM_OUTPUT_COST_PER_1M_TOKENS` set to verified Gemini billing rates; `AI_DAILY_SPEND_CAP_USD` and `AI_MONTHLY_SPEND_CAP_USD` approved.
- [ ] **PostgreSQL backup & restore drill:** Automated PostgreSQL backup configured and a full restore tested into an isolated database. **[Pending External Decision]**
- [ ] **Migration review & dry-run:** Pre-migration DB backup taken; `python run_migrations.py --dry-run` reviewed; maintenance window planned if applying migration `017` to an existing large `messages` table.
- [ ] **Admin account security:** Initial admin created via interactive `create_admin.py` (no password on CLI); strong unique password; operator accounts provisioned with least privilege.
- [ ] **CORS origin approval:** `ALLOWED_ORIGINS` contains only approved `https://` production origins (no wildcards, no localhost).
- [ ] **Trusted proxy configuration:** `TRUSTED_PROXY_IPS` set to exact reverse-proxy IP(s)/CIDR(s) so rate limiting uses real client IPs and resists `X-Forwarded-For` spoofing. **[Pending External Decision]**
- [ ] **TLS / reverse proxy:** HTTPS termination configured in front of port `8000` (required for `Secure` cookies and HSTS). **[Pending External Decision]**
- [ ] **Persistent attachment storage:** Dedicated POSIX volume mounted at `/app/uploads`, owned by UID/GID `10001` (`0750`), with sufficient disk capacity and monitoring.
- [ ] **Upload backup & restore drill:** Coordinated backup of `/app/uploads` alongside PostgreSQL tested and verified. **[Pending External Decision]**
- [ ] **Logging & monitoring:** `LOG_FORMAT=json` and `LOG_LEVEL=INFO` verified; container stdout shipped to log storage; alerts configured on `/ready` failures, `5xx` spikes, and disk usage. **[Pending External Decision]**
- [ ] **Health & readiness verification:** `GET /health` (`200`), `GET /ready` (`200`), Docker `HEALTHCHECK` (`healthy`), and `/docs` disabled (`404` in production) confirmed.
- [ ] **Request timeout alignment:** Reverse proxy / load balancer read timeout exceeds worst-case synchronous chat/vision turn duration (aligned with `LLM_TIMEOUT_SECONDS` and `UVICORN_TIMEOUT_GRACEFUL_SHUTDOWN`).
- [ ] **Single-instance deployment confirmed:** Backend runs as a single container instance while `STORAGE_BACKEND=local` is in use (or shared/object storage is implemented before scaling replicas). **[Pending External Decision]**
- [ ] **Agency website & domain integration:** Production domains, frontend hosting, and DNS finalized. **[Pending External Decision]**
- [ ] **Retention schedule:** `python run_retention.py --dry-run` verified and recurring `--execute` schedule configured. **[Pending External Decision]**
- [ ] **Incident ownership & escalation:** On-call owner, Gemini/DB escalation contacts, and rollback runbook access confirmed. **[Pending External Decision]**

---

## 11. Related Repository Documentation

- [README.md](../README.md) — Repository overview and local development quick start.
- [docs/09-system-architecture.md](09-system-architecture.md) — System architecture and component boundaries.
- [docs/10-database-design.md](10-database-design.md) — Logical database entities and relationships.
- [docs/11-api-specification.md](11-api-specification.md) — API contract.
- [docs/12-security-privacy.md](12-security-privacy.md) — Security and privacy controls.
- [docs/decisions/architecture-decisions.md](decisions/architecture-decisions.md) — Accepted ADRs and open technical decisions.

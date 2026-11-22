# 12 — Security, Privacy and Governance

## Security objectives

Protect prospect information, agency knowledge, credentials, business operations and external integrations against unauthorized access, disclosure, manipulation and misuse.

## Identity and access

- Separate prospect and operator experiences.
- Visitor conversation access (`backend/app/visitor_auth.py`) uses `HttpOnly`, `SameSite=lax`, `Secure` (in production) cookies (`visitor_session`) backed by SHA-256 token hashes in `visitor_sessions`. Expired or revoked sessions are never silently renewed, explicit revocation (`POST /api/visitor/session/revoke`) immediately blocks access, and tokens rotate on `POST /api/visitor/session/rotate` and upon PII/contact handoff submission (`POST /api/conversations/{id}/handoff`).
- **Cookie deployment assumption:** `SameSite=lax` assumes the frontend and backend share a same-site origin/domain (e.g., `localhost:3000` / `localhost:8000` locally, or a reverse proxy / same registrable domain in production) so `fetch(..., { credentials: "include" })` and `<img>` attachment requests carry the cookie. A future third-party embeddable widget on external domains (M6) will require a scoped widget token or `SameSite=none; Secure`.
- Authenticate operators.
- Apply role-based access control and least privilege.
- Restrict administrative and commercial actions to authorized roles.
- Use short-lived, secure session credentials where appropriate.
- Protect cookies with secure, HttpOnly and SameSite settings when cookie sessions are used.
- Add MFA for privileged operator accounts where supported.

## Data protection

- Use TLS in transit.
- Encrypt databases, backups and object storage at rest.
- Store secrets in environment injection or a secrets manager.
- Minimize collection of personal data.
- Restrict transcript access.
- Define retention by data category and purpose.
- Support correction, export and deletion workflows where legally required.
- Ensure logs do not accidentally contain secrets or unnecessary personal information.

## Consent and international obligations

The agency serves international prospects. Determine applicable privacy and electronic-marketing requirements based on the prospect's location, channel and business context. Obtain legal advice for applicable obligations; this document is not legal advice.

Record consent/notice versions and purposes. Marketing consent must not be assumed from starting a support or sales conversation. Provide a clear opt-out where applicable.

### Implemented Consent, Deletion & Retention Controls (`M4.3`)
- **AI & Privacy Notice:** The visitor chat UI (`/`) displays an upfront AI disclosure (English and Bangla) explaining Google Gemini processing, stored data, and how to export or delete data under centralized `privacy_policy_v1`.
- **Follow-up Consent & AI Withdrawal:** `POST /api/conversations/{id}/handoff` enforces `follow_up_consent=true` and matching `policy_version`, persisting an auditable `ConsentRecord` (`contact_follow_up`). Withdrawing `chat_ai_processing` consent via `POST /api/conversations/{id}/consent` immediately blocks all subsequent LLM provider calls (`extract_facts`, `generate_reply`, `vision_reply`, `repair_reply`) for that conversation with HTTP `403` until explicitly re-granted; contact follow-up consent remains independent.
- **Export & Conditional Deletion:** Visitors can export their own conversation (`GET /api/conversations/{id}/export`) and request deletion (`POST /api/conversations/{id}/privacy-request`). Conversations without active leads or open/in-progress handoffs are deleted immediately; active sales inquiries create a `privacy_requests` ticket for `admin` review. Only `open` privacy requests may transition to `completed` or `rejected` (non-`open` transitions return `409 Conflict`).
- **Retention & Durable File Deletion (`backend/app/retention.py`, `storage_deletion_jobs`):** File deletions from visitor, admin, privacy-request, and retention workflows are queued in `storage_deletion_jobs` inside the DB deletion transaction and retried idempotently during `/admin/privacy` (`POST /api/admin/retention/run`) without exposing internal storage keys. Retention supports `dry_run` and execution modes for unlinked uploads (`>24h`), expired/revoked sessions (`>30d`), and inactive conversations (`>180d`) without active leads, active handoffs, or open privacy requests.
- **Backup Limitation:** Database backups retain deleted records until the backup snapshot expires on its rotation schedule.

## AI-specific threats

- Prompt injection in user messages and documents.
- Malicious or misleading retrieved content.
- Tool misuse and unauthorized actions.
- Cross-customer or cross-tenant data leakage.
- Data exfiltration through model prompts/logs.
- Model hallucination and unsupported commercial claims.
- Denial of service and cost-exhaustion attacks.

## Mitigations

- Treat all external content as untrusted.
- Use allowlisted tools with typed schemas.
- Apply authorization outside the model.
- Require confirmation/approval for consequential actions.
- Restrict outbound network destinations.
- For live website URL audits (`backend/app/url_audit.py`), allow only `http`/`https`, reject `localhost`/`.local`/`.internal` and private/loopback/link-local/metadata IPs across DNS resolution and up to 3 redirects, enforce a 5-second timeout and 512 KB HTML cap, and treat all extracted page text as untrusted external data.
- Limit file type, size and parsing resources.
- Apply rate limits, quotas and token limits.
- **Rate limiting (`backend/app/rate_limit.py`):** Fixed-window counters in PostgreSQL (`rate_limit_counters`) enforced atomically via `INSERT ... ON CONFLICT DO UPDATE` across conversation creation, messages, attachments, handoffs, session rotation/revocation, and admin login. `X-Forwarded-For` is ignored unless the immediate peer IP is in `TRUSTED_PROXY_IPS`. Expired counter windows are cleaned via `cleanup_expired_rate_limit_counters`.
- **AI spending & reservation controls (`backend/app/usage_controls.py`):** Every provider call (extraction, text/vision reply, repeat repair) acquires a serialized `app_settings` (`ai_budget_guard`) row lock, checks `ai_spending_paused`, validates explicit positive token pricing (`LLM_INPUT_COST_PER_1M_TOKENS` / `LLM_OUTPUT_COST_PER_1M_TOKENS`), reconciles expired `pending` leases (`lease_expires_at <= now` where lease exceeds max provider timeout), enforces daily/monthly/per-session caps, and writes a `pending` reservation before calling Gemini. Failed/timed-out calls release unused reservations; missing pricing or database failures fail closed (`503`).
- Separate public and internal knowledge.
- Test tenant isolation if multi-tenant.
- Maintain audit logs for approvals and external actions.
- Red-team prompt injection and data leakage.

## Human approval

Human approval is mandatory for:
- Final price/quotation.
- Discounts or commercial exceptions.
- Contractual terms.
- Scope commitments outside approved catalogue.
- Delivery commitments.
- Refunds, payment actions or binding orders.
- Sensitive/high-risk integrations.

## Incident response

Define owners and procedures for credential exposure, data breach, prompt-injection exploitation, provider compromise, accidental disclosure and service outage. Include containment, investigation, notification assessment, recovery and lessons learned.

## Production readiness gate

Do not launch publicly until authentication, authorization, privacy notice, retention, deletion, backup/restore, monitoring, rate limits, secrets management and incident ownership are in place.

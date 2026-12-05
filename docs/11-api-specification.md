# 11 — API Specification (Initial)

Use `/api/v1` prefix. JSON over HTTPS. All request and response schemas must be validated. This is a proposed contract, not an implemented API declaration.

The local API currently uses `/api` and accepts `preferred_language` on conversation creation and message submission. Supported values are `auto`, `bn` and `en`; the preference is stored on the conversation. `auto` follows the latest prospect message, including Bangla, Banglish and mixed-language text.

## Public chat endpoints

### `POST /api/v1/conversations`
Create a conversation.

Request:
```json
{
  "channel": "website",
  "locale": "en",
  "preferred_language": "auto",
  "consent": {
    "analytics": false,
    "marketing": false
  }
}
```

Response:
```json
{
  "conversation_id": "uuid",
  "status": "active",
  "created_at": "2026-01-01T12:00:00Z"
}
```

### `POST /api/v1/conversations/{conversation_id}/messages`
Submit a user message.

Request:
```json
{
  "message": "I need a website for my business",
  "client_message_id": "uuid",
  "preferred_language": "auto",
  "attachment_id": null
}
```

The local development API also provides:
- `POST /api/conversations/{conversation_id}/attachments` (`multipart/form-data`, field `file`): validates PNG/JPEG/WebP magic bytes and a 5 MB limit, stores the image locally, and returns an `id` and `url` to reference via `attachment_id` on message submission (non-empty text is still required).
- `GET /api/conversations/{conversation_id}/attachments/{attachment_id}`: serves the stored image with validated `Content-Type` and `X-Content-Type-Options: nosniff`.
- **Automatic Live Website URL Audit on message submission:** when a prospect includes a public `http(s)://` or `www.` URL in `POST /api/conversations/{conversation_id}/messages`, `backend/app/url_audit.py` inspects at most one URL per turn (SSRF-checked, 5s timeout, 512 KB HTML cap), records a `url_audited` step in `processing_trace`, and injects the snapshot as untrusted external context.
- `POST /api/conversations/{conversation_id}/handoff`: requires explicit `follow_up_consent=true` and matching `policy_version`, records a `ConsentRecord` (`contact_follow_up`), saves the handoff request, and rotates the visitor session cookie.
- `GET /api/privacy/policy`: returns the active `policy_version` (`privacy_policy_v1`).
- `POST /api/conversations/{conversation_id}/consent`: records or withdraws consent (`chat_ai_processing`, `contact_follow_up`) idempotently.
- `GET /api/conversations/{conversation_id}/export`: exports the owned visitor's conversation, messages, attachment metadata, and consent records as JSON (excluding internal prompts, lead notes, and secrets).
- `POST /api/conversations/{conversation_id}/privacy-request`: handles `export` or conditional `delete` (immediate deletion when no active lead/handoff exists; otherwise creates an open `privacy_requests` review item).
- **Rate limits & AI spending responses:** Public endpoints return `429 Too Many Requests` with `Retry-After` when rate limits are exceeded, and `503 Service Unavailable` with a safe user-facing message (preserving the visitor's message) when AI spending is paused, capped, or unconfigured.
- **Admin AI Usage & Privacy endpoints:**
  - `/api/admin/ai-usage/summary` & `PATCH /api/admin/ai-usage/settings`. Summary daily/monthly metrics are scoped to their respective periods; per-conversation metrics use lifetime completed estimated costs plus pending reserved costs, including conversations with no activity in the current month, consistent with enforcement.
  - `DELETE /api/admin/leads/{lead_id}`, `DELETE /api/admin/conversations/{conversation_id}` (deletes associated lead PII + physical attachments while preserving `ai_usage_logs` without PII)
  - `GET /api/admin/privacy-requests`, `PATCH /api/admin/privacy-requests/{id}`, `POST /api/admin/retention/run` (`dry_run` / execution, `admin` only, audited).

Response:
```json
{
  "message_id": "uuid",
  "assistant_message": {
    "role": "assistant",
    "content": "What does your business do, and what would you like the website to help you achieve?"
  },
  "processing_trace": [
    {
      "id": "reply_generated",
      "label": "Gemini generated a reply and the API validated its JSON response.",
      "status": "completed",
      "duration_ms": 842.1
    }
  ],
  "conversation_state": {
    "stage": "discovery",
    "handoff_required": false
  }
}
```

The local development API currently returns a safe `processing_trace` with stage IDs, status, and elapsed time. It excludes message content, prompts, credentials, and hidden reasoning. This diagnostic trace is not a configurable workflow and should remain behind appropriate operator access if exposed in a deployed operator dashboard.

### `GET /api/v1/conversations/{conversation_id}`
Return permitted conversation summary/state. Do not expose internal prompts, credentials or hidden reasoning.

### `POST /api/v1/conversations/{conversation_id}/handoff`
Request human assistance. Validate availability and return a task/reference status; do not claim a human has accepted unless confirmed.

## Protected operator endpoints

- `GET /api/v1/admin/leads`
- `GET /api/v1/admin/leads/{lead_id}`
- `PATCH /api/v1/admin/leads/{lead_id}`
- `GET /api/v1/admin/conversations/{conversation_id}`
- `POST /api/v1/admin/leads/{lead_id}/approve-quote`
- `POST /api/v1/admin/knowledge/documents`
- `POST /api/v1/admin/knowledge/documents/{document_id}/approve`

All admin routes require authentication, role authorization and audit logging. Quote approval must validate the quote record and authorized approver; do not accept free-form model output as the quote.

### Admin AI provider configuration

These local `/api/admin` endpoints are restricted to authenticated `admin` users. State-changing requests validate `Origin`/`Referer`; connection tests are rate-limited per administrator. Responses and audit metadata never include raw API keys, encrypted credentials or encryption keys.

- `GET /api/admin/ai-config` — Returns provider, active approved model, key source, masked key hint, encryption readiness, connection status, and credential test/update timestamps. A configured key is reported as `configured_untested` unless a successful test is recorded; environment fallback remains available.
- `POST /api/admin/ai-config/test-connection` — Accepts `{ "provider": "google", "api_key": "...", "model": "gemini-2.5-flash" }`. Validates the key and allowlisted model, then makes a bounded, minimal Gemini model metadata request. Returns a safe category (`ok`, `invalid_credentials`, `model_unavailable`, `rate_limited`, `timeout`, `service_unavailable`, or `provider_error`), status, message, and timestamp. Only a passing test returns a short-lived verification token. This endpoint never activates or stores the candidate key.
- `POST /api/admin/ai-config/credentials` — Accepts `{ "provider": "google", "api_key": "...", "model": "...", "verification_token": "..." }`. Activates only the exact key, provider, model, and Admin identity bound to a non-expired successful test token. Credentials are encrypted before persistence; credential and selected model changes plus audit event commit atomically.
- `PATCH /api/admin/ai-config/model` — Accepts `{ "provider": "google", "model": "gemini-2.5-flash" }`; rejects any model outside the server-side approved list.
- `GET /api/admin/ai-config/audit-history?limit=20&offset=0` — Returns paginated connection-test, credential-activation and model-update audit records for authorized Admins.

Connection tests do not alter active credentials, and a failed test cannot be activated. Changing the active model clears the current credential's tested status until the matching key/model pair is tested and activated, preventing a stale success indicator. The API does not expose a credential-read operation. Operators receive `403`; unauthenticated callers receive `401`.

## API requirements

- Use request IDs and correlation IDs.
- Support idempotency for message submission and external actions.
- Validate payload sizes and content types.
- Apply rate limits and abuse protection.
- Return stable error codes and safe messages.
- Never return stack traces or provider secrets.
- Use pagination for collections.
- Document schemas with OpenAPI.
- Version breaking changes.
- Define authentication and session-token design before public production launch.

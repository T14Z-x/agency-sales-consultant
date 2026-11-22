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
- `POST /api/conversations/{conversation_id}/handoff`: records a prospect-submitted callback/follow-up request (`contact_name`, `contact_email`, `contact_phone`, `reason`) in `handoff_requests` and rotates the visitor session cookie.
- **Rate limits & AI spending responses:** Public endpoints return `429 Too Many Requests` with `Retry-After` when rate limits are exceeded, and `503 Service Unavailable` with a safe user-facing message (preserving the visitor's message) when AI spending is paused, capped, or unconfigured.
- **Admin AI Usage endpoints (`/api/admin/ai-usage/summary`, `PATCH /api/admin/ai-usage/settings`):** `operator`+`admin` can inspect daily/monthly requests, tokens, estimated spend, rate-limit rejections, and pricing status; `admin` only can toggle emergency AI pause, spending caps, and token pricing (audited).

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

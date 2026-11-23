# 28 — Website Integration Specification

**Date:** 2026-11-23<br>
**Branch:** `feature/website-assistant-integration`<br>
**Status:** Implementation-verified visitor integration contract; outbound webhooks and external website mounting remain **proposed / pending**

---

## A. Integration Overview

The AI Sales Consultant consists of:
- **FastAPI Backend (`backend/app/`):** Owns conversation persistence, visitor session authentication, rate limiting, AI spending controls, Gemini adapter (`llm_adapter.py`), sales intelligence/qualification (`sales_intelligence.py`), live URL auditing (`url_audit.py`), local image storage (`storage.py`), privacy/retention (`retention.py`), and admin operations (`admin_routes.py`).
- **PostgreSQL Database:** Stores conversations, messages, attachments, visitor sessions, leads, profile facts, handoff requests, consent records, privacy requests, and AI usage logs.
- **Next.js Frontend (`frontend/`):** Hosts the full-page visitor chat (`frontend/app/page.tsx`), the admin console (`frontend/app/admin/`), reusable visitor chat logic (`frontend/lib/visitor-chat/`), extracted UI components (`frontend/components/visitor-chat/`), `FloatingChatWidget.tsx`, and the local `/widget-preview` route.

### Responsibility Split
- **Agency Website (external repository):** Mounts the chat widget (via `<iframe>` or React/script integration once decided), configures the API base URL (`NEXT_PUBLIC_API_URL`), and optionally receives signed webhook notifications if implemented. It must **never** connect directly to PostgreSQL, embed Gemini API keys, or duplicate sales/qualification logic.
- **AI Sales Consultant Backend:** Remains the single source of truth for AI conversation, lead qualification, service matching, privacy/consent enforcement, and human handoff persistence.

---

## B. Verified REST API Contract

All visitor endpoints are defined in `backend/app/main.py` with schemas in `backend/app/schemas.py`. There is **no** `/api/v1` prefix in the current implementation; routes are mounted under `/api`.

| Purpose | Method & Path | Auth & Origin | Request Fields | Response Structure & Status Codes | Used by Frontend |
|---|---|---|---|---|---|
| **Create conversation** | `POST /api/conversations` (`main.py:275`) | `require_visitor_origin_check`, `get_or_create_visitor_session` (issues `visitor_session` cookie if none sent) | `ConversationCreateRequest` (`schemas.py:94`): `title` (`string`, default `"New conversation"`, max 255), `initial_message` (`string \| null`, max 4000), `preferred_language` (`"auto" \| "en" \| "bn"`, default `"auto"`) | `200` `Conversation` (`id`, `title`, `status`, `preferred_language`, `created_at`, `messages[]`); `401` invalid/expired cookie (clears cookie); `403` origin rejected; `429` IP rate limit (`Retry-After`) | Yes (`api.ts`, retries once on `401`) |
| **Load conversation** | `GET /api/conversations/{conversation_id}` (`main.py:317`) | `require_visitor_session`, ownership check | Path: `conversation_id` | `200` `Conversation` (`messages[]` with optional `attachment` summary); `401` missing/invalid session; `404` missing or non-owned conversation | Yes (`api.ts`) |
| **Send message** | `POST /api/conversations/{conversation_id}/messages` (`main.py:471`) | `require_visitor_origin_check`, `require_visitor_session`, `require_owned_conversation` | `MessageCreateRequest` (`schemas.py:100`): `client_message_id` (`string`, 1–64), `content` (`string`, 1–4000), `preferred_language?` (`"auto" \| "en" \| "bn"`), `attachment_id?` (`string`, 1–64) | `200` `MessageResponse` (`id`, `role`, `content`, `created_at`, `attachment`, `processing_trace[]`, `handoff_suggested`, `handoff_id`); `403` origin or `detail.code === "ai_consent_withdrawn"`; `404` conversation/attachment missing; `409` duplicate `client_message_id` mismatch or already-linked attachment; `429` rate limit; `503` AI unavailable/paused | Yes (`api.ts`) |
| **Upload attachment** | `POST /api/conversations/{conversation_id}/attachments` (`main.py:342`) | `require_visitor_origin_check`, `require_visitor_session`, `require_owned_conversation` | `multipart/form-data` field `file` | `201` `AttachmentUploadResponse` (`id`, `conversation_id`, `mime_type`, `original_filename`, `size_bytes`, `url`, `created_at`); `400` empty; `401`/`403`/`404`; `413` >5 MB; `415` unsupported MIME; `429` rate limit | Yes (`api.ts`) |
| **Retrieve attachment** | `GET /api/conversations/{conversation_id}/attachments/{attachment_id}` (`main.py:439`) | `require_visitor_session`, `require_owned_conversation` | Path: `conversation_id`, `attachment_id` | `200` raw image bytes (`Content-Type`: validated MIME, `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`); `401` session; `404` not found | Yes (`<img src>`) |
| **Submit handoff** | `POST /api/conversations/{conversation_id}/handoff` (`main.py:1104`) | `require_visitor_origin_check`, `require_visitor_session`, `require_owned_conversation` | `HandoffCreateRequest` (`schemas.py:43`): `reason` (`"human_requested" \| "quote_requested" \| "discovery_required" \| "other"`), `contact_name?`, `contact_email?`, `contact_phone?`, `notes?`, `follow_up_consent` (`bool`), `policy_version` (`string`) | `200` `HandoffCreateResponse` (`id`, `conversation_id`, `reason`, `status`, `created_at`) + rotates `visitor_session` cookie; `422` missing `follow_up_consent` or `policy_version` mismatch; `429` rate limit | Yes (`api.ts`) |
| **Read privacy policy** | `GET /api/privacy/policy` (`main.py:1099`) | Public (no session required) | None | `200` `{"policy_version": "<settings.privacy_policy_version>"}` | Yes (`api.ts`) |
| **Update AI consent** | `POST /api/conversations/{conversation_id}/consent` (`main.py:1182`) | `require_visitor_origin_check`, `require_visitor_session`, `require_owned_conversation` | `ConsentUpdateRequest` (`schemas.py:66`): `purpose` (`"chat_ai_processing" \| "contact_follow_up"`), `state` (`"granted" \| "withdrawn"`), `policy_version`, `source` (`"chat_ui" \| "handoff_form" \| "api"`) | `200` `ConsentRecordResponse` (`id`, `purpose`, `state`, `policy_version`, `source`, `created_at`); `422` `policy_version` mismatch; `429` rate limit | Yes (`api.ts`) |
| **Export conversation** | `GET /api/conversations/{conversation_id}/export` (`main.py:1233`) | `require_visitor_session`, `require_owned_conversation` | Path: `conversation_id` | `200` JSON (`policy_version`, `exported_at`, `conversation`, `messages[]`, `consent_records[]`); `401`/`404` | Yes (`api.ts`) |
| **Request data deletion** | `POST /api/conversations/{conversation_id}/privacy-request` (`main.py:1302`) | `require_visitor_origin_check`, `require_visitor_session`, `require_owned_conversation` | `PrivacyRequestCreate` (`schemas.py:82`): `request_type` (`"export" \| "delete"`), `contact_email?` | `200` `PrivacyRequestResponse` (`outcome`: `"deleted_immediately" \| "review_requested" \| "export_ready"`, `message`, `request_id?`, `status?`); `429` rate limit | Yes (`delete` only in `api.ts`) |
| **Revoke visitor session** | `POST /api/visitor/session/revoke` (`main.py:217`) | `require_visitor_origin_check`, `require_visitor_session` | None | `200` `{"status": "revoked"}` (clears cookie); `401`/`403`/`429` | Not used by frontend |
| **Rotate visitor session** | `POST /api/visitor/session/rotate` (`main.py:246`) | `require_visitor_origin_check`, `require_visitor_session` | None | `200` `{"status": "rotated"}` (issues new cookie, transfers conversation ownership); `401`/`403`/`429` | Not used by frontend |

---

## C. Visitor Session and Security

- **Cookie (`backend/app/visitor_auth.py:23,50-69`):**
  - Name: `visitor_session`
  - Value: opaque `secrets.token_urlsafe(32)` stored as a SHA-256 hash in `visitor_sessions`.
  - Attributes: `HttpOnly=True`, `SameSite="lax"`, `Secure=(app_env.lower() == "production")`, `path="/"`, `max_age=settings.visitor_session_ttl_seconds` (default `604800` / 7 days, `config.py:21`).
- **Session Lifecycle (`visitor_auth.py:122-196`):**
  - Issued automatically on `POST /api/conversations` when no `visitor_session` cookie is present.
  - Invalid/expired cookies are cleared with `401` (never silently renewed).
  - Automatically rotated (`rotate_visitor_session`) when `POST .../handoff` elevates a session with PII.
- **Origin Validation (`visitor_auth.py:72-91`):**
  - All state-changing visitor endpoints run `require_visitor_origin_check`, comparing `Origin` (or `Referer` origin fallback) against `allowed_origins_list()`. In `production`, missing `Origin`/`Referer` returns `403`.
- **CORS & Credentials (`main.py:108-114`, `config.py:22`):**
  - `CORSMiddleware` uses `allow_origins=allowed_origins_list()` (default `"http://localhost:3000"`), `allow_credentials=True`, `allow_methods=["*"]`, `allow_headers=["*"]`.
  - Frontend calls must include `credentials: 'include'`.
- **Same-Site vs. Cross-Site Limitations:**
  - `SameSite=lax` cookies work on same-site deployments (e.g., `agency.com` + `api.agency.com`, or an `<iframe>` served from the API's site).
  - On **cross-site** deployments (agency website on Domain A, API on Domain B), browsers block `SameSite=lax` cookies on `fetch(..., { credentials: 'include' })` and `<img src>` attachment requests. Moving to cross-site JS embedding would require owner approval for `SameSite=None; Secure` (plus strict `allowed_origins`).
- **Deployment Variables to Review (`backend/app/config.py`):**
  - `APP_ENV`, `APP_SECRET_KEY`, `DATABASE_URL`, `ALLOWED_ORIGINS`, `TRUSTED_PROXY_IPS`, `LLM_API_KEY`, `AI_SPENDING_PROTECTION_ENABLED`, `LLM_INPUT_COST_PER_1M_TOKENS`, `LLM_OUTPUT_COST_PER_1M_TOKENS`, `PRIVACY_POLICY_VERSION`.

---

## D. Conversation, Lead, and Handoff Lifecycle

1. **Message Submission & AI Reply (`main.py:471-1058`):**
   - Validates `client_message_id` idempotency, enforces session/IP rate limits, checks `ai_consent_withdrawn`, optionally inspects one public URL (`url_audit.py`), runs Gemini extraction + reply generation behind `usage_controls.py`, and persists both turns atomically.
2. **Lead Qualification (`main.py:778-784`):**
   - `upsert_lead_and_merge_facts` merges extracted facts (protecting operator-confirmed facts), and `recompute_lead_intelligence` scores fit/intent/readiness and matches **approved** `service_catalog` items.
3. **Automatic Handoff Suggestion (`main.py:786-794, 1052-1056`):**
   - `detect_handoff_reason` may create/update a `HandoffRecord` without contact details; `MessageResponse.handoff_suggested` is `true` until email or phone is recorded.
4. **Explicit Handoff & Consent (`main.py:1104-1180`):**
   - Requires `follow_up_consent: true` and matching `policy_version`. Records `contact_follow_up` consent idempotently, saves contact fields, rotates `visitor_session`, and surfaces the handoff in `/admin/handoffs` and `/admin/leads`.
5. **Persistence & Admin Visibility:**
   - Stored in PostgreSQL (`conversations`, `messages`, `leads`, `lead_profile_facts`, `handoff_requests`, `consent_records`, `privacy_requests`).

---

## E. Attachment Flow

- **Supported Formats & Size (`main.py:380-396`, `storage.py:9-31`):** `PNG`, `JPEG`, and `WebP` only (validated via magic bytes), max `5 MB` (`settings.max_upload_bytes`).
- **Upload & Retrieval:** `POST .../attachments` stores files under `settings.upload_dir/<conversation_id>/<attachment_id>.<ext>` and returns a relative `url`. `GET .../attachments/{attachment_id}` requires a valid `visitor_session` cookie and conversation ownership.
- **Retention:** Deletions enqueue `storage_deletion_jobs` (`retention.py`) for durable file cleanup.
- **External Embedding Note:** Because image URLs require the `visitor_session` cookie, cross-site embeds cannot load attachment thumbnails unless hosted same-site or via `<iframe>`.

---

## F. Webhook Specification — PROPOSED, NOT IMPLEMENTED

> **Status: PROPOSED ONLY.** No outbound webhook dispatcher, event queue, or notification system currently exists in `backend/app/`.

### Delivery & Security Proposal
- **Mechanism:** Backend transactional outbox (`webhook_deliveries`) + async worker sending HTTPS `POST` requests with bounded retries and exponential backoff.
- **Headers:** `X-Webhook-Id` (UUID for idempotency), `X-Webhook-Event`, `X-Webhook-Timestamp`, and `X-Webhook-Signature: sha256=<HMAC-SHA256(secret, timestamp + "." + raw_body)>`.
- **Privacy Principle:** Avoid raw chat transcripts and omit contact PII unless explicitly approved by the business owner.

### Proposed Events

1. **`lead.qualified`**
```json
{
  "event_id": "evt_01J...",
  "event_type": "lead.qualified",
  "occurred_at": "2026-11-23T10:00:00Z",
  "conversation_id": "conv_...",
  "lead_id": "lead_...",
  "scores": { "fit": 82, "intent": 75, "readiness": 70 },
  "recommended_services": ["brand-strategy", "web-platform"]
}
```

2. **`handoff.requested`** *(Note: sharing `contact_email` / `contact_phone` directly in webhook payloads requires explicit owner approval; default proposal sends boolean presence flags and IDs so an authenticated backend/admin fetch retrieves PII.)*
```json
{
  "event_id": "evt_01J...",
  "event_type": "handoff.requested",
  "occurred_at": "2026-11-23T10:01:00Z",
  "conversation_id": "conv_...",
  "lead_id": "lead_...",
  "handoff_id": "hoff_...",
  "reason": "human_requested",
  "status": "open",
  "contact_present": { "email": true, "phone": false }
}
```

3. **`conversation.status_changed`**
```json
{
  "event_id": "evt_01J...",
  "event_type": "conversation.status_changed",
  "occurred_at": "2026-11-23T10:05:00Z",
  "conversation_id": "conv_...",
  "previous_status": "active",
  "new_status": "handed_off"
}
```

---

## G. Recommended Integration Architecture

- **Synchronous Chat:** Agency website widget communicates exclusively with FastAPI REST endpoints (`/api/conversations*`, `/api/privacy/policy`).
- **Asynchronous Notifications (Planned):** Backend emits signed webhooks on `handoff.requested` / `lead.qualified`.
- **Hard Boundaries:** No direct website access to PostgreSQL or Gemini credentials; no second chatbot/backend.
- **Embed Options & Tradeoffs:**
  - **Option 1 — `<iframe>` Embed (`/embed` route hosted alongside API/frontend):** Complete CSS isolation from the agency website and first-party/same-site `visitor_session` cookies (`SameSite=lax` works without third-party cookie issues). Tradeoff: slightly more sizing/postMessage coordination for open/close bounds.
  - **Option 2 — Direct React/Script Mount (with Shadow DOM or scoped CSS):** Native DOM integration on the agency site, but requires either same-site API subdomain hosting (`api.agency.com`) or `SameSite=None; Secure` cookies if hosted cross-site.
  - Final choice depends on the production domain/hosting topology.

---

## H. Deployment and Security Checklist

- [ ] Set `NEXT_PUBLIC_API_URL` to the production HTTPS API base URL.
- [ ] Configure `ALLOWED_ORIGINS` on FastAPI with the exact website origin(s) (never `*`).
- [ ] Enforce HTTPS and `APP_ENV=production` so `visitor_session` sets `Secure=True` and `require_visitor_origin_check` requires `Origin`/`Referer`.
- [ ] Configure `AI_SPENDING_PROTECTION_ENABLED=true`, `LLM_INPUT_COST_PER_1M_TOKENS`, and `LLM_OUTPUT_COST_PER_1M_TOKENS`.
- [ ] Validate `visitor_session` cookie issuance, `401` expiry handling, and session rotation on handoff.
- [ ] Test image attachment upload (`<= 5 MB`, PNG/JPEG/WebP) and retrieval (`<img src>`) under the target origin/embed topology.
- [ ] Verify AI consent withdrawal (`403 ai_consent_withdrawn`), re-granting, export, and deletion requests.
- [ ] Verify `429 Retry-After` rate limiting and `503` AI-unavailable fallback behavior.
- [ ] Run end-to-end production smoke tests across desktop and mobile viewports.

---

## I. Open Owner Decisions

1. **Hosting & domain topology:** Same-site subdomain (`agency.com` + `api.agency.com`) vs. separate domains.
2. **Embed format:** `<iframe>` embed vs. React/script mount on the agency website.
3. **Cross-site cookie policy (if cross-site JS mount is chosen):** Approval for `SameSite=None; Secure` vs. keeping `SameSite=lax` via `<iframe>` or same-site hosting.
4. **Webhook destinations & PII sharing:** Target endpoint(s) and whether contact PII may be included in `handoff.requested` payloads.
5. **First-release notifications:** Whether email, Slack, or CRM notifications are required at launch.

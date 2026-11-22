# 10 — Database Design (Logical)

This is a logical starting point. Exact SQL types, indexes and normalization should be finalized during implementation.

## Core entities

### `contacts`
- `id` UUID primary key
- `name` nullable
- `email` nullable
- `phone` nullable
- `preferred_language` nullable
- `timezone` nullable
- `created_at`, `updated_at`
- Consent records should be separate and purpose-specific.

### `leads`
- `id` UUID
- `contact_id` nullable FK
- `status`
- `source_channel`
- `fit_assessment` JSON/structured fields
- `purchase_intent_assessment`
- `readiness_assessment`
- `owner_user_id` nullable
- `created_at`, `updated_at`

### `conversations`
- `id` UUID
- `lead_id` nullable FK
- `channel`
- `preferred_language` (`auto`, `bn`, `en`)
- `status`
- `current_sales_stage`
- `started_at`, `ended_at`
- `summary` nullable
- `workflow_version`

### `messages`
- `id` UUID
- `conversation_id` FK
- `role` (`system`, `user`, `assistant`, `tool`)
- `content` or protected content reference
- `created_at`
- `metadata` JSON
- `token_usage` optional
- Do not store hidden chain-of-thought.

### `message_attachments`
- `id` UUID
- `conversation_id` FK
- `message_id` nullable unique FK (at most 1 image per message; bound on message submission)
- `storage_key` (server-generated path under local `uploads/` or future object storage)
- `original_filename` (sanitized for display)
- `mime_type` (`image/png`, `image/jpeg`, `image/webp`)
- `size_bytes`, `sha256`
- `visual_summary` nullable text (concise factual description used on follow-up turns)
- `created_at`

### `customer_profiles`
- `id` UUID
- `lead_id` FK
- `profile_data` JSONB initially, or normalized tables if querying requires it
- `version`
- `updated_at`

### `profile_facts`
- `id` UUID
- `profile_id` FK
- `field_name`
- `normalized_value` JSONB
- `evidence_message_id` nullable FK
- `source_type`
- `confidence`
- `confirmation_status`
- `created_at`, `superseded_at`

### `service_catalog`
- `id` UUID or stable slug
- `name`
- `description`
- `capabilities` JSONB
- `exclusions` JSONB
- `active`
- `version`
- `approved_at`

### `recommendations`
- `id` UUID
- `lead_id` FK
- `conversation_id` FK
- `service_ids` JSONB
- `rationale`
- `supporting_facts` JSONB
- `assumptions` JSONB
- `complexity` JSONB
- `status`
- `created_at`

### `knowledge_documents` and `knowledge_chunks`
Store source metadata, approval/version status, content references, chunk text or secure references, embedding vector and access labels.

### `human_tasks`
- `id` UUID
- `lead_id` FK
- `conversation_id` nullable FK
- `task_type`
- `reason`
- `status`
- `assigned_to`
- `due_at`
- `created_at`, `completed_at`

### `audit_events`
Record actor, action, resource, timestamp, outcome and safe metadata for sensitive actions.

### `consent_records`
Record subject, purpose, channel, state, source, timestamp, policy version and withdrawal.

### Implemented Security & Usage Tables (Migrations `010`–`011`)
- **`visitor_sessions` (`010`):** `id`, unique `token_hash` (SHA-256), `expires_at`, `revoked_at`, `rotated_from_id`, `created_at` (linked via `conversations.visitor_session_id`).
- **`app_settings` (`011`):** `key` PK, `value`, `updated_by`, `updated_at` (stores `ai_budget_guard`, `ai_spending_paused`, spend caps, and token pricing overrides).
- **`rate_limit_counters` & `rate_limit_events` (`011`):** Atomic fixed-window buckets and rejection event log.
- **`ai_usage_logs` (`011`):** Per-provider-call reservation and completion log (`operation`, `provider`, `model`, `status`, `input_tokens`, `output_tokens`, `total_tokens`, `reserved_cost_usd`, `estimated_cost_usd`, `latency_ms`, `lease_expires_at`, `error_code`, `created_at`, `completed_at`).
- **`consent_records` (`012`):** `id`, `visitor_session_id`, `conversation_id`, `lead_id`, `purpose` (`chat_ai_processing`, `contact_follow_up`), `state` (`granted`, `withdrawn`), `policy_version`, `source` (`chat_ui`, `handoff_form`, `api`), `created_at`.
- **`privacy_requests` (`012`):** `id`, `conversation_id`, `visitor_session_id`, `request_type` (`export`, `delete`), `status` (`open`, `completed`, `rejected`), `contact_email`, `notes`, `handled_by`, `created_at`, `completed_at`.

## Relationships

- One contact may have multiple leads over time.
- One lead may have multiple conversations.
- One conversation has many messages.
- One lead has one or more profile versions.
- Profile facts link to evidence messages where possible.
- A lead may have multiple recommendations and human tasks.
- Knowledge documents have many chunks.

## Data design rules

- Use UUIDs or non-guessable identifiers for externally exposed records.
- Store timestamps in UTC; preserve user timezone separately.
- Store currency as ISO 4217 code with amount, never amount alone.
- Store dates and deadlines with timezone/context.
- Index lookup keys and foreign keys.
- Use JSONB for flexible profile attributes initially, but promote high-value query fields to columns when needed.
- Define retention and deletion semantics before launch.
- Use database migrations and backup/restore tests.
- If SaaS is approved, include `tenant_id` in every tenant-owned entity and enforce isolation at database and application layers.

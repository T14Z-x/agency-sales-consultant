# Architecture Decision Register

Use this document to distinguish confirmed decisions from proposed defaults and unanswered questions.

## Status vocabulary
- `proposed`: recommended, not yet approved.
- `accepted`: explicitly approved.
- `rejected`: considered and not selected.
- `superseded`: replaced by a later decision.
- `open`: requires user/business decision.

## Accepted product decisions (approved by project owner)

### ADR-001 — Agency-first, SaaS-later ownership
- Status: `accepted`
- Decision: Build and validate the system for the owner's website development agency first. Keep boundaries clean so a multi-agency SaaS model can be considered later.
- Consequences:
  - Do not build SaaS billing, tenant provisioning or self-service agency onboarding in the MVP.
  - Avoid hardcoding agency facts throughout prompts and code; keep business configuration and service catalogue data manageable.
  - Use an explicit `organization_id`/tenant-ready boundary where it is low-cost and does not add unnecessary complexity. Full tenant isolation is a later architecture gate.
  - Do not claim the current system is SaaS-ready until isolation, authorization, billing and operational requirements are implemented and tested.

### ADR-002 — Website chat is the first channel
- Status: `accepted`
- Decision: Build website chat first. WhatsApp and email are later channel integrations.
- Consequences:
  - First release focuses on website chat UX, session continuity and operator handoff.
  - Channel-independent conversation and sales-intelligence services should sit behind the website chat adapter.
  - Future channels must reuse the same customer profile and sales workflow rather than create separate intelligence systems.
  - Do not implement WhatsApp/email integrations in the first vertical slice.

### ADR-003 — Human approval for commercial commitments
- Status: `accepted`
- Decision: AI independently handles discovery, service recommendations and draft proposal preparation. A human approves prices, discounts, final scope, contracts and other commercial commitments.
- Consequences:
  - AI-generated proposals are drafts with explicit status and version.
  - Approval must identify the authorized human, timestamp, approved content/version and audit event.
  - The model cannot bypass approval by phrasing a commitment conversationally.
  - No automatic binding quote, contract, discount or payment action in MVP.

### ADR-004 — Modular monolith initially
- Status: `proposed`
- Recommendation: one backend application with clear modules and a graph-based workflow.
- Consequence: lower operational complexity; split services only when measurable needs justify it.

### ADR-005 — Hosted-first hybrid model strategy
- Status: `accepted`
- Decision: Use hosted AI models as the primary inference path. Use local models for selected tasks where quality, privacy, latency or cost make them appropriate.
- Consequences:
  - Implement a provider abstraction and keep model choice configurable.
  - Select the initial hosted provider/model after a short capability, cost, latency and structured-output evaluation.
  - Local inference via Ollama is optional and task-specific, not a hard dependency.
  - Do not assume local inference is free; account for hardware, power, operations and maintenance.
  - Route tasks by measured quality and cost, not assumptions.
  - Do not send sensitive information to a provider without an approved data-processing and privacy assessment.

### ADR-006 — PostgreSQL as system of record
- Status: `proposed`
- Recommendation: PostgreSQL first; pgvector when semantic search is needed.
- Consequence: avoid adding a separate vector database until scale or retrieval quality requires it.

### ADR-007 — Google Gemini as the initial hosted provider
- Status: `accepted`
- Decision: Use Google's Gemini Developer API for the initial hosted-model adapter. The initial configurable model is `gemini-3.1-flash-lite`, selected after a live synthetic test because `gemini-3.8-flash` returned generation timeouts.
- Consequences:
  - Keep the model name configurable and the provider integration behind application-owned code.
  - Set `store=false` for requests; this avoids storing Interactions API records for conversation continuity, but does not replace a provider data-privacy review.
  - Use synthetic test data until Google's terms and the agency's privacy requirements are reviewed.
  - A Google API key is required locally and must remain in an ignored `.env` file.

### ADR-008 — Local image attachment storage and visual-summary memory (prototype)
- Status: `accepted`
- Decision: Support 1 uploaded image (PNG, JPEG, or WebP, max 5 MB) per user message with required text, stored on local disk (`uploads/`, git-ignored) behind `backend/app/storage.py` with metadata and a concise `visual_summary` in PostgreSQL (`message_attachments`).
- Consequences:
  - Image bytes are sent to Gemini on the turn they are attached; follow-up turns receive only the stored factual `visual_summary` to keep latency and token costs low.
  - Uploaded images and any text visible inside them are treated as untrusted prospect content (`EVAL-010`).
  - Moving to object storage (S3/R2/MinIO) for production requires replacing only `backend/app/storage.py` and adding session access control on attachment retrieval.

## Open business/product questions

### Q-004 — Business knowledge inventory
- Status: `open`
- Current answer: Some materials exist, but they need to be organised.
- Next action: inventory current materials, classify sensitivity and approval status, identify gaps, then create approved customer-facing knowledge sources and restricted internal references.
- Required categories: service descriptions, portfolio/case studies, FAQs, process, technologies, policies, pricing/quotation rules and contact/escalation details.

## Technical decisions to record later

- Whether to use Gemini Developer API or Vertex AI for deployment beyond the local prototype.
- Local model(s) and eligible tasks.
- Authentication/session strategy.
- Hosting provider and deployment topology.
- Embedding model and vector dimensions.
- Database hosting and backup policy.
- File/object storage.
- CRM and calendar providers.
- Analytics/observability stack.
- Data retention schedule.
- Supported languages and currencies.
- SaaS tenancy and billing architecture if expansion is approved.

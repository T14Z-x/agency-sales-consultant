# Full Functionality Checklist

**Status:** Planning checklist
**Goal:** Deliver a safe, useful AI sales consultant that can be embedded on websites for the owner's agency.
**Scope boundary:** This plan does not include self-service SaaS for multiple independent agencies. That requires a separate product and tenant-isolation decision.

This checklist records the implementation reported in [`milestone.md`](../milestone.md) and the work needed to reach a controlled public launch. The checked items reflect that report; they should be re-verified before release.

Status key: `[x]` reported complete, `[~]` implemented but validation remains, `[ ]` not complete.

## What is already in place

- [x] FastAPI backend and Next.js frontend foundations.
- [x] PostgreSQL persistence for conversations and messages, with migrations.
- [x] Ordered user/assistant messages and duplicate-message protection.
- [x] Gemini adapter with validated response schema, timeout and bounded retries.
- [x] Website chat connected end to end to the API and model using synthetic data.
- [x] Basic chat error handling and a read-only request-processing trace.
- [x] Backend tests and frontend production-build verification are reported in `milestone.md`.
- [ ] Production deployment, public-site widget, and production safeguards are not complete.

## Milestone 2 — Build the consultative sales workflow (Multi-Division)

**Requirements:** FR-002–FR-013, FR-022, FR-026, NFR-010

- [ ] Confirm and approve the agency profile, service catalogue (all 24 seeded services in `006`/`008` start as `draft`), service scope and exclusions, and escalation contact.
- [~] Define typed workflow state for intent, discovery, profile, recommendation, readiness and escalation (`backend/app/sales_intelligence.py` uses deterministic Python stages; LangGraph workflow is deferred).
- [x] Extract prospect facts with evidence, confidence, source and confirmation status (`extract_profile_facts`, `profile_facts`, verified in `test_sales_intelligence.py`).
- [~] Merge profile updates safely and honor operator corrections (`upsert_lead_and_merge_facts` protects operator-confirmed facts; explicit contradiction flagging `EVAL-011` remains open).
- [~] Select the next useful discovery question from known information (`missing_info_json` fed to prompt; requires `EVAL-*` evaluation for one-question-at-a-time adherence).
- [x] Add deterministic multi-division service matching against approved services only, with technical-review flags (`recompute_lead_intelligence`, verified in `test_sales_intelligence.py`).
- [x] Keep profile completeness, lead fit, purchase intent, readiness and recommendation confidence distinct.
- [x] Keep commercial rules deterministic: no invented prices, discounts, delivery dates or commitments (`prompts/*.md` + backend rules).
- [x] Add Live Website URL Audit (`backend/app/url_audit.py`) with SSRF protection, timeout, and size cap (4 unit tests pass with `httpx.MockTransport`).
- [~] Add conversation language preference, automatic language matching and a visitor override. Language preference is stored per conversation and the chat has Auto/Bangla/English controls.
- [~] Add model instructions for Bangla script, Banglish, English and mixed-language conversations. Real model quality still needs fluent-speaker evaluation.
- [x] Backend suite (`44 passed` across `test_main.py`, `test_llm_adapter.py`, `test_admin.py`, `test_sales_intelligence.py`, `test_url_audit.py`), `next lint`, and `next build` pass. Live language quality still needs fluent-speaker evaluation.

**Exit criteria**

- Representative conversations produce correctable profiles with evidence.
- The assistant asks at most one primary discovery question per turn.
- Recommendations cite known needs and surface missing information rather than forcing a match.
- Bangla and English replies pass human review for clarity, naturalness and sales-policy compliance.

## Milestone 3 — Approved knowledge and human operations

**Requirements:** FR-014, FR-017–FR-018; Q-004

- [~] Inventory agency materials and mark each item's owner, audience, freshness, permission and approval status (`knowledge_documents` table seeded with 4 `draft` policy/process docs; agency materials still need review and approval).
- [ ] Approve customer-facing service descriptions, FAQs, process, portfolio/case studies and policies in `/admin/services` and `/admin/knowledge`.
- [x] Exclude `draft`, `archived`, and `internal_only` knowledge from customer-facing retrieval (`retrieve_approved_knowledge`, verified in `test_sales_intelligence.py`).
- [x] Add structured lookup for approved knowledge (keyword matching in `sales_intelligence.py`; vector search deferred until justified).
- [x] Build a protected operator view (`/admin`, `/admin/conversations`, `/admin/leads`, `/admin/services`, `/admin/knowledge`, `/admin/handoffs`, `/admin/audit`) with Argon2 auth and RBAC (`test_admin.py`).
- [x] Allow authorized operators to confirm, correct, or reject facts and record audit events (`PATCH /api/admin/leads/{id}/facts/{fact_id}`, `audit_logs`).
- [x] Connect a real human-handoff queue (`handoff_requests` + `POST /api/conversations/{id}/handoff` + `/admin/handoffs`) without falsely claiming a human has accepted.
- [ ] Add live prompt/tone editor (`/admin/prompts`), user management (`/admin/users`), and `proposal_drafts` commercial approval workflow (`ADR-003`), plus clean up duplicate routes in `backend/app/admin_routes.py`.

**Exit criteria**

- Customer-facing agency claims can be traced to approved sources.
- Operators can review and correct AI output.
- A human request reaches the configured destination without a false promise of follow-up.

## Milestone 4 — Production security, privacy and reliability

**Requirements:** FR-016, NFR-001–NFR-008; security production-readiness gate

- [ ] Review the model provider's data terms and approve the privacy basis before sending real prospect data.
- [x] Publish an AI & Privacy notice in English/Bangla; implement `consent_records`, visitor JSON export, conditional self-service deletion, admin lead/conversation deletion, and idempotent retention cleanup (`M4.3`, `test_privacy_and_retention.py`).
- [x] Add secure conversation-session access (`HttpOnly` `visitor_session` cookies, SHA-256 DB hashing, uniform `404` ownership, atomic rotation) (`M4.1`, `test_visitor_auth.py`).
- [x] Add operator authentication, role authorization and audit logging (`test_admin.py`).
- [x] Add API rate limits, abuse protection, request/token limits and model-spend controls (`M4.2`, `test_rate_limit_and_usage.py`; PostgreSQL staging concurrency load check & verified Gemini pricing still required before production).
- [x] Add Admin-only Gemini provider status, encrypted candidate-key activation after a bounded real connection test, approved model selection, secret-safe audit history, origin protection and rate limiting (`backend/tests/test_ai_provider_admin_api.py`, `/admin/usage`; automated suites pass locally, live Gemini acceptance remains outstanding).
- [ ] Configure production secrets outside source control and keep provider credentials exclusively on the backend.
- [ ] Enforce HTTPS and configure production origins, cookies and security headers appropriately.
- [ ] Add operational metrics, correlation IDs, alerting and safe logs that avoid unnecessary transcript or personal-data exposure.
- [ ] Set up database backups and verify restore; test migrations and deployment rollback.
- [ ] Test provider outages, malformed model output, repeated requests and unauthorized access attempts.
- [ ] Complete a security/privacy review and resolve critical or high-severity findings before public launch.

**Exit criteria**

- Privacy, access, abuse, backup/restore and outage behavior have been tested.
- No known critical/high security issue remains open.
- No secret or unnecessary sensitive conversation content is exposed in the browser or logs.

## Milestone 5 — Embeddable website chat

**Requirements:** FR-001, FR-005, NFR-008–NFR-010

- [ ] Package the chat as an installable embed (for example, a small loader that displays an isolated hosted chat).
- [ ] Provide a copy/paste installation snippet and clear setup/removal instructions.
- [ ] Support per-site configuration for branding, welcome text, language and approved agency identity.
- [ ] Restrict configuration and usage to registered site IDs/domains; do not treat CORS as authentication.
- [ ] Ensure the embed exposes no provider key or privileged credential.
- [ ] Validate responsive layouts, keyboard use, accessible labels, loading/error states and mobile behavior.
- [ ] Test on representative plain HTML, WordPress and React sites, including common Content Security Policy constraints.
- [ ] Verify the production frontend, API and database work together over HTTPS from an external test site.

**Exit criteria**

- A site owner can install, configure and remove the chat without modifying the AI backend.
- The widget works on the agreed test platforms and fails safely when the API is unavailable.
- A site cannot use another site's private configuration or access its conversations.

## Milestone 6 — Controlled pilot and launch

**Requirements:** FR-015, NFR-001–NFR-010; release gates in `docs/13-testing-evaluation.md`

- [ ] Deploy separate development/staging and production environments.
- [ ] Run the evaluation scenarios for pricing, changing requirements, complex requests, human requests, privacy requests and prompt injection.
- [ ] Add Bangla/Banglish versions of the relevant evaluation scenarios and review them with fluent speakers.
- [ ] Measure response quality, p50/p95 latency, failure rate and model cost; set acceptable thresholds before launch.
- [ ] Have an operator review a representative sample of pilot conversations and record corrections.
- [ ] Pilot on the agency's own website with an explicit human escalation route and a way to disable the widget.
- [ ] Fix high-impact issues and obtain owner approval before wider deployment.

**Exit criteria**

- All P0 requirements have passing tests or documented manual verification.
- No fabricated price or commercial commitment appears in the release evaluation set.
- Provider failure, privacy handling, handoff and deletion flows are verified.
- The owner approves pilot quality, operating costs and support procedures.

## Later: support multiple independent agencies

Do not treat “embeddable on multiple websites” as equivalent to “multi-agency SaaS.” If independent agencies need their own accounts and data, first approve a separate scope covering tenant isolation, per-agency knowledge and branding, operator authorization, onboarding, billing, support and tenant-specific retention. Do not claim SaaS readiness until isolation and authorization have been implemented and tested.

## Related documentation

- [Development roadmap](14-development-roadmap.md)
- [Implementation plan](16-implementation-plan.md)
- [Functional requirements](03-functional-requirements.md)
- [Security and privacy](12-security-privacy.md)
- [Testing and evaluation](13-testing-evaluation.md)
- [Business knowledge inventory](15-business-knowledge-inventory.md)

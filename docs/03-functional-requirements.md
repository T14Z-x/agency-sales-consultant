# 03 — Functional Requirements

Priority: `P0` required for MVP, `P1` valuable next, `P2` later. Status is initially `planned`.

| ID | Priority | Requirement | Acceptance criterion |
|---|---|---|---|
| FR-001 | P0 | Start and resume a chat session | A session has a stable ID and can be resumed according to retention policy |
| FR-002 | P0 | Understand conversation intent | Common intents are classified and uncertain cases can be `unknown` |
| FR-003 | P0 | Extract customer facts | Extracted fields validate against schemas and retain provenance/confidence |
| FR-004 | P0 | Merge customer profile | New facts update relevant fields without silently erasing known facts |
| FR-005 | P0 | Preserve conversation roles | User and assistant messages are stored with correct roles and order |
| FR-006 | P0 | Assess profile completeness | Completeness is field-based, explainable and not represented as purchase probability |
| FR-007 | P0 | Select next discovery question | The system asks at most one primary question per turn unless user asks multiple |
| FR-008 | P0 | Recommend relevant service | Recommendation includes rationale, evidence and unresolved assumptions |
| FR-009 | P0 | Identify complexity signals | Complexity factors are visible and are not treated as a quote |
| FR-010 | P0 | Explain pricing uncertainty | The AI identifies cost drivers without fabricating commercial figures |
| FR-011 | P0 | Handle ready-to-buy intent | Offer approved next step and prepare a handoff |
| FR-012 | P0 | Human escalation | User can request a person; high-risk/uncertain cases can be flagged |
| FR-013 | P0 | Generate sales summary | Summary includes needs, known facts, gaps, recommendation and next action |
| FR-014 | P0 | Use approved knowledge | Retrieved claims are grounded in current approved sources |
| FR-015 | P0 | Validate model output | Invalid structured output is rejected, repaired safely or escalated |
| FR-016 | P0 | Record consent and privacy choices | Consent state and relevant timestamps are stored where required |
| FR-017 | P0 | Admin review of lead | Authorized operator can view and correct lead/profile information |
| FR-018 | P0 | Audit important actions | Commercial approvals, exports and external actions are auditable |
| FR-019 | P1 | Schedule consultation | Booking uses a connected calendar and confirms only returned availability |
| FR-020 | P1 | CRM integration | Lead data syncs through an explicit, retry-safe integration |
| FR-021 | P1 | Follow-up workflow | Follow-up requires channel permission, timing policy and opt-out handling |
| FR-022 | P1 | Multilingual conversation | Supported languages are configured and evaluated |
| FR-023 | P1 | Operator feedback | Operators can mark recommendation/summary quality and correct facts |
| FR-024 | P2 | Additional channels | WhatsApp/email can connect to the same customer and conversation intelligence |
| FR-025 | P2 | Multi-agency SaaS | Tenant provisioning, billing and strict data isolation are implemented only if approved |
| FR-026 | P1 | Live website URL audit | Public HTTP/HTTPS URLs shared in chat are inspected safely (SSRF checks, timeout, size cap) to surface UX/SEO/platform signals as untrusted context; blocked or unreachable URLs are reported honestly without guessing |

## Non-functional requirements

| ID | Requirement | Initial acceptance target |
|---|---|---|
| NFR-001 | Reliability | Provider/API failure produces a safe, user-friendly fallback |
| NFR-002 | Latency | Establish and measure p50/p95 targets during MVP; do not promise before baseline |
| NFR-003 | Security | Secrets are externalized; access is authenticated and authorized |
| NFR-004 | Privacy | Collect minimum necessary data and define retention/deletion |
| NFR-005 | Maintainability | Modular boundaries, typed schemas, migrations and tests |
| NFR-006 | Observability | Correlation IDs, structured operational logs and error metrics |
| NFR-007 | Portability | Model provider can be changed through an adapter/configuration layer |
| NFR-008 | Scalability | Stateless API workers where practical; shared durable state |
| NFR-009 | Accessibility | Chat interface supports keyboard navigation and accessible labels |
| NFR-010 | Internationalization | Currency, timezone and language are explicit fields, not inferred assumptions |

## Requirement governance

Each requirement must be linked to:
- Implementation module.
- Test case(s).
- Owner/approver.
- Status.
- Relevant decision record.

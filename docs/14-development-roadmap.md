# 14 — Development Roadmap

## Phase 0 — Product and business decisions
**Deliverables**
- Confirm ownership model, first channel, autonomy boundaries and model strategy.
- Approve service catalogue and commercial rules.
- Gather agency documents and case studies.
- Define target customer segments and ideal lead criteria.

**Exit gate:** unresolved decisions are either answered or explicitly accepted as provisional.

## Phase 1 — Technical foundation
**Deliverables**
- Repository and development environment.
- FastAPI and Next.js skeleton.
- Configuration and secrets handling.
- PostgreSQL schema and migrations.
- Logging, request IDs and health checks.
- CI checks and test framework.

**Exit gate:** application starts locally; database migration and basic tests work.

## Phase 2 — Conversation foundation
**Deliverables**
- Create/resume sessions.
- Persist messages with correct roles.
- Basic chat UI.
- Provider adapter and timeout/fallback handling.
- Basic intent detection.

**Exit gate:** a conversation survives API restart and provider failure is handled safely.

## Phase 3 — Customer intelligence
**Deliverables**
- Profile schema.
- Fact extraction with provenance.
- Safe merge/conflict rules.
- Profile completeness assessment.
- Next-question selection.

**Exit gate:** test conversations produce accurate, correctable profiles.

## Phase 4 — Sales workflow and recommendation
**Deliverables**
- Workflow stages and transitions.
- Service catalogue.
- Recommendation rules and explanations.
- Complexity assessment.
- Lead fit, intent and readiness kept separate.

**Exit gate:** scenario suite demonstrates recommendations are evidence-based and uncertain cases are not forced.

## Phase 5 — Knowledge and human operations
**Deliverables**
- Knowledge ingestion and approval.
- Retrieval with source metadata and access controls.
- Operator lead/conversation view.
- Handoff and human task management.
- Draft project brief.

**Exit gate:** operator can review and correct AI output; customer-facing claims are grounded.

## Phase 6 — Controlled pilot
**Deliverables**
- Limited production pilot.
- Monitoring and cost controls.
- Human review of conversations.
- Feedback and evaluation dashboard.
- Privacy and operational runbooks.

**Exit gate:** agreed quality and safety thresholds are met.

## Phase 7 — Expansion
Potential additions:
- Calendar booking.
- CRM integration.
- WhatsApp/email channels.
- Approved follow-up automation.
- Multilingual support.
- More advanced analytics.
- SaaS/multi-tenant capabilities if approved.

## Development practice

- Work on one module at a time.
- Create an issue/task linked to requirement IDs.
- Write acceptance tests before or alongside implementation.
- Keep architecture decision records.
- Update docs and status after each milestone.
- Do not add an agent, database, queue or service merely because a framework supports it.

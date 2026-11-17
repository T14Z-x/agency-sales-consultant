# 16 — Next Implementation Plan

**Plan status:** proposed execution plan based on approved product decisions.
**Implementation status:** first local chat slice is in progress; see [`milestone.md`](../milestone.md) for verified progress and remaining work.

## Goal of the first implementation milestone

Create a reliable local development foundation and prove one end-to-end website-chat conversation can be persisted and answered through the hosted model adapter. Do not begin with RAG, CRM, WhatsApp, proposal generation or multi-agent complexity.

## Workstream 0 — Prepare business inputs (parallel with technical setup)

Tasks:
1. Gather existing agency documents, links, portfolio entries and examples.
2. Create an inventory using `15-business-knowledge-inventory.md`.
3. Identify outdated, confidential or unapproved material.
4. Approve a minimal service catalogue and agency profile.
5. Define human handoff destination and who is authorized to approve commercial matters.

Deliverable: a small, verified business knowledge pack. RAG ingestion can wait until this pack is approved.

## Workstream 1 — Repository and developer environment

Tasks:
1. Create Git repository and use this documentation as its baseline.
2. Install supported Python and Node.js versions (pin exact versions in project config after checking environment).
3. Create backend FastAPI application.
4. Create frontend Next.js TypeScript application.
5. Add formatting, linting, type checking and test commands.
6. Add `.env.example`; keep `.env` ignored.
7. Add Docker Compose for local PostgreSQL. Add Redis only when a concrete use is implemented.
8. Add health endpoints and request/correlation IDs.

Acceptance:
- Frontend and backend start locally.
- Backend health endpoint works.
- Database connection works.
- Migrations run from a clean database.
- No secrets are committed.

## Workstream 2 — Persistence and conversation API

Tasks:
1. Design initial migrations for conversations and messages.
2. Implement conversation creation.
3. Implement message submission with idempotency key.
4. Persist user and assistant roles correctly.
5. Add conversation retrieval with access control.
6. Add input size limits and rate limiting baseline.

Acceptance:
- A conversation survives application restart.
- Duplicate client message ID does not create duplicate messages.
- Unauthorized access to another conversation is rejected.
- Unit and API tests cover success and failure paths.

## Workstream 3 — Hosted model adapter

Tasks:
1. Select candidate hosted providers/models.
2. Evaluate tool calling, structured output, language quality, latency, cost and data-processing terms.
3. Implement one provider adapter behind an internal interface.
4. Add timeout, bounded retries, error mapping and usage/cost telemetry.
5. Add a deterministic fallback response for provider outage.
6. Keep model, provider and temperature configurable.

Acceptance:
- Provider can be changed without rewriting conversation/business logic.
- Invalid model output is validated and handled safely.
- Provider outage does not lose the user's persisted message.
- No API key is exposed to frontend or logs.

## Workstream 4 — First consultative conversation workflow

Tasks:
1. Define typed workflow state.
2. Implement intent detection for greeting, discovery, pricing, objection, ready-to-buy, human request and unknown.
3. Implement extraction into a minimal customer profile.
4. Implement safe profile merge and conflict handling.
5. Implement a next-question selector that asks one useful question.
6. Generate a response using the validated state.
7. Add explicit human-request escalation behaviour.

Acceptance:
- The AI does not repeat already-known facts as questions.
- The AI asks one primary question at a time.
- User and assistant message roles remain correct.
- The profile only contains facts supported by conversation evidence.
- Pricing questions do not cause invented prices.
- Human requests produce a real handoff state or an honest unavailable response.

## Workstream 5 — Evaluation before expanding

Tasks:
1. Implement at least EVAL-001 through EVAL-010 from `13-testing-evaluation.md`.
2. Create a small labeled extraction dataset from synthetic/example conversations.
3. Review a sample of conversations manually.
4. Record extraction, recommendation, safety, latency and cost baselines.
5. Fix high-impact failures before adding features.

Acceptance:
- No fabricated price or commercial commitment in the evaluation suite.
- High-impact extracted facts have evidence.
- Provider errors and malformed outputs are handled.
- Operator can inspect the conversation and structured profile.

## Explicitly deferred

Do not implement in the first milestone:
- WhatsApp or email channel.
- SaaS tenant provisioning or subscription billing.
- Autonomous follow-up outreach.
- Automatic quote calculation or approval.
- Payments/contracts.
- Complex multi-agent architecture.
- Full RAG ingestion before source materials are reviewed.
- CRM/calendar integrations before core workflow is stable.

## Suggested first vertical slice

`Prospect opens website chat → creates conversation → sends message → backend persists message → workflow classifies intent → hosted model produces validated reply → backend persists assistant reply → frontend displays reply.`

Then add structured profile extraction and discovery state in the next slice.

## First VS Code task

Create the repository from this documentation package, inspect the environment, and scaffold only the frontend/backend shells plus local PostgreSQL and migrations. Before selecting exact dependency versions, check current compatibility and pin them in the project files. Do not scaffold all future modules at once.

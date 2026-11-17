# 09 — System Architecture

## Architecture goals

- Modular, testable and replaceable components.
- Central shared intelligence across future channels.
- Durable customer and conversation state.
- Deterministic business controls around model behaviour.
- Provider portability and operational visibility.
- Avoid premature microservices and unnecessary infrastructure.

## Logical architecture

```mermaid
flowchart TD
    Prospect[Prospect] --> Chat[Next.js Website Chat]
    Chat --> API[FastAPI Application API]
    API --> Auth[Session and Access Control]
    API --> Orchestrator[LangGraph Sales Workflow]
    Orchestrator --> Extract[Intent and Fact Extraction]
    Orchestrator --> Profile[Customer Intelligence]
    Orchestrator --> Recommend[Recommendation Engine]
    Orchestrator --> Retrieve[Knowledge Retrieval]
    Orchestrator --> Tools[Permissioned Business Tools]
    Extract --> Models[Model Provider Adapter]
    Retrieve --> Models
    Orchestrator --> DB[(PostgreSQL)]
    Retrieve --> Vector[(pgvector)]
    Tools --> CRM[CRM / Calendar / Notifications]
    API --> Admin[Operator Dashboard]
    Admin --> DB
    Admin --> Approval[Human Approval Workflow]
    Approval --> Tools
```

## Component responsibilities

### Frontend
- Next.js + TypeScript.
- Customer chat UI.
- Consent and privacy notices.
- Accessible and responsive interaction.
- Operator dashboard in a separate protected area.
- Never expose provider keys or privileged tool credentials.

### Backend API
- FastAPI.
- Session and identity handling.
- Request validation and rate limiting.
- Business services and authorization.
- Orchestration invocation.
- Response shaping and persistence.

### AI orchestration
- LangGraph workflow with typed state.
- Explicit nodes for intent, extraction, profile update, assessment, retrieval, recommendation, response and escalation.
- Durable checkpoints only when needed; select persistence strategy deliberately.
- Avoid creating many autonomous agents before a concrete need exists.

### Model adapter
- Provider-neutral application interface.
- Hosted providers initially; optional Ollama.
- Model-specific structured output and tool-call capability checks.
- Timeouts, retry budgets, fallback policy and cost telemetry.
- Do not assume every provider supports identical features.

### Data
- PostgreSQL for transactional records.
- pgvector for semantic retrieval if needed.
- Redis optional for cache, rate limiting or queue coordination; do not make it mandatory until justified.
- Object storage optional for uploaded assets and source documents.

### Integrations
- CRM, calendar, email and messaging are adapters.
- External actions require authorization, idempotency and audit records.
- Begin with mock adapters in development.

## Suggested repository structure

```text
ai-sales-consultant/
├── AGENTS.md
├── README.md
├── docs/
├── ai-instructions/
├── frontend/
│   ├── app/
│   ├── components/
│   ├── features/
│   └── lib/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   ├── core/
│   │   ├── domain/
│   │   ├── services/
│   │   ├── workflows/
│   │   ├── providers/
│   │   ├── repositories/
│   │   └── schemas/
│   └── tests/
├── infrastructure/
├── tests/
└── .env.example
```

## Deployment

Proposed hybrid Docker deployment:
- Frontend and API deployed as separate containers.
- PostgreSQL on managed or self-hosted infrastructure with backups.
- Optional Redis and object storage.
- Hosted LLM API initially; optional private Ollama runtime.
- TLS termination, secrets manager/environment injection, monitoring and alerting.

## Architectural constraints

- Start as a modular monolith, not microservices.
- Keep domain logic independent from LangGraph and provider SDKs where practical.
- Do not store only in-memory conversation state.
- Use Alembic or equivalent database migrations.
- Use background jobs for slow integrations and follow-ups.
- Design for channel adapters to call the same sales intelligence service.

## Operational concerns

Define environment separation, backup/restore, migration rollback, model spend limits, provider outages, rate limits, data deletion, incident response and deployment rollback before production.

## Approved deployment and product constraints

- Build for one agency first. Do not implement SaaS billing, agency self-service onboarding or full tenant administration in the MVP.
- Keep agency configuration and service knowledge out of hardcoded prompts. This reduces later migration cost if SaaS is pursued.
- Website chat is the only initial customer channel. WhatsApp and email are later adapters over shared conversation, profile and workflow services.
- Hosted model inference is the default. Local inference is an optional, measured route for selected tasks.
- The AI may produce a draft proposal, but the proposal remains non-binding until an authorized human approves the exact version.

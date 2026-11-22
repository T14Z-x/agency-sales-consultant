# Agency Sales Consultant

An AI-powered consultative sales system for a multi-division creative, digital marketing, software, and AI agency.

[![CI](https://github.com/t14z-x/agency-sales-consultant/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/t14z-x/agency-sales-consultant/actions/workflows/ci.yml)
![Python 3.14](https://img.shields.io/badge/Python-3.14-3776AB?logo=python&logoColor=white)
![Node.js 20.19](https://img.shields.io/badge/Node.js-20.19-339933?logo=nodedotjs&logoColor=white)
![Next.js 14](https://img.shields.io/badge/Next.js-14-000000?logo=nextdotjs&logoColor=white)

**Documentation version:** 1.0.0<br>
**Status:** Initial product and technical baseline; several business decisions remain open.<br>
**Purpose:** Single source of truth for product intent, AI behaviour, architecture, implementation and evaluation.

## Local development snapshot

This repository includes a working local development prototype backed by PostgreSQL, FastAPI, Next.js, and Google Gemini. See [`milestone.md`](milestone.md) and [`docs/21-whats-new-today.md`](docs/21-whats-new-today.md) for verified progress, remaining work, and limitations. Continued LLM use requires a local `LLM_API_KEY`.

**Implemented capabilities (development prototype):**
- **Visitor Chat (`/`):** Light and dark themes, bilingual support (`Auto` / English / Bangla / Banglish), drag-and-drop/paste image sharing (`PNG`, `JPEG`, `WebP`, max 5 MB) with Gemini vision analysis, 4-division starter cards (*Brand & Design*, *Growth & Marketing*, *Web, Apps & CRM*, *AI & Automation*), Markdown reply rendering, local recent-chat resumption, and an always-accessible callback/handoff contact form.
- **Live Website URL Audit:** Safe, SSRF-protected live inspection of prospect-shared URLs (`backend/app/url_audit.py`) extracting UX, SEO, mobile viewport, CTA, and platform hints as untrusted context.
- **Sales Intelligence:** Automatic evidence-backed customer profile extraction, separate `Fit` / `Intent` / `Readiness` qualification, deterministic multi-service matching against **approved** services only, and grounded retrieval from **approved** customer-facing knowledge docs.
- **Prompt Presets (`prompts/`):** Switchable tone presets (`human.md` / `classic.md` via `LLM_PROMPT_STYLE` in `.env`).
- **Admin & Operator Console (`/admin`):** Role-based (`admin` / `operator`) console with Overview charts, Conversations & Uploaded Images viewer, Leads & Profiles fact review, Service Catalogue approval, Knowledge Base approval, Human Handoff queue, and Audit Log.

## Start here

1. Read [`docs/00-project-overview.md`](docs/00-project-overview.md).
2. Read [`AGENTS.md`](AGENTS.md) before asking an AI coding assistant to modify the project.
3. Read the product and AI specifications before implementing a feature.
4. Check [`docs/decisions/architecture-decisions.md`](docs/decisions/architecture-decisions.md) before changing architectural assumptions.
5. Update documentation whenever an approved requirement or implementation changes.

## Quick start

### Requirements

- Python 3.14
- Node.js 20.19.x (see [`.nvmrc`](.nvmrc))
- Docker, for local PostgreSQL

### Backend

```bash
cd backend
python -m pip install -r requirements.txt
pytest
uvicorn app.main:app --reload
```

Before using the Google Gemini provider, copy `.env.example` to `.env` in the project root and set `LLM_API_KEY`. Keep the key local; do not commit or share it.

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### PostgreSQL

```bash
docker compose up -d postgres
python backend/run_migrations.py
```

### Admin dashboard

After applying migrations and installing backend dependencies, create an admin
account from the `backend` directory. The command securely prompts for the
password; do not pass it on the command line:

```bash
cd backend
python create_admin.py --email you@example.com --name "Your Name" --role admin
```

Then open `http://localhost:3000/admin` and sign in with that account. The
bootstrap command updates an existing account with the same email, so it can
also be used to reset that account's password. The dashboard currently includes
Overview, Conversations & Images, Leads & Profiles, Service Catalogue, Knowledge
Base, Handoffs, and Audit Log; see [`docs/19-admin-dashboard-plan.md`](docs/19-admin-dashboard-plan.md)
for remaining planned features (live prompt editor, quote approvals, and user management).

The project intentionally keeps the first milestone lean: no SaaS tenancy, no outbound WhatsApp/email integrations and no autonomous pricing logic.

## CI

GitHub Actions runs the backend test suite and builds the frontend on pushes and pull requests to `main`. The CI badge above will show its live status after `t14z-x/agency-sales-consultant` is created and the workflow has run.

## GitHub repository

The local Git branch is `main` and its `origin` is configured as `https://github.com/t14z-x/agency-sales-consultant.git`. Recent commits are pushed to `origin/main`; keep `.env` and `uploads/` local and untracked.

## License

This project is released under the [MIT License](LICENSE).

## Security

See [SECURITY.md](SECURITY.md) for private vulnerability reporting guidance and [the security and privacy requirements](docs/12-security-privacy.md). This prototype is not production-ready.

## Approved decisions

- Agency first; SaaS may be considered later.
- Website chat first; WhatsApp and email later.
- AI handles discovery, recommendations and draft proposals; humans approve commercial commitments.
- Hosted models primarily; local models for selected tasks.
- Existing agency materials need inventory, review and approval before knowledge-base ingestion.

## Project status

The product and technical specifications remain the canonical blueprint. Implementation is in progress; the presence of a planned or scaffolded component does not mean it has been fully implemented, tested, or deployed.

## Proposed initial baseline

- Product: AI-powered sales consultant for a multi-division creative, digital marketing, software, and AI agency (Brand & Creative, Digital Growth, Technology & Digital Products, AI & Automation).
- Initial channel: website chat.
- Frontend: Next.js + TypeScript.
- Backend: Python + FastAPI.
- AI orchestration: LangGraph; LangChain integrations where useful.
- Primary data store: PostgreSQL.
- Semantic retrieval: pgvector when required.
- Deployment: Docker-based hybrid deployment.
- Model strategy: provider abstraction; hosted model initially with optional local inference through Ollama.
- Commercial safety: AI may discover, analyse and draft; human approval required for prices, discounts, contractual terms and final quotations.

These are proposed defaults, not immutable requirements. See the open decisions register.

## Documentation map

| File | Purpose |
|---|---|
| `docs/00-project-overview.md` | Product definition and goals |
| `docs/01-product-vision.md` | Vision, users, scope and success |
| `docs/02-business-context.md` | Agency, services, customer segments and sales context |
| `docs/03-functional-requirements.md` | Functional requirements and acceptance criteria |
| `docs/04-ai-behaviour.md` | AI role, conversation rules, safety and response behaviour |
| `docs/05-customer-intelligence.md` | Customer profile, memory and lead intelligence |
| `docs/06-sales-workflow.md` | Sales stages, transitions and escalation |
| `docs/07-recommendation-engine.md` | Service matching and project complexity |
| `docs/08-knowledge-base-rag.md` | Approved knowledge, ingestion and retrieval |
| `docs/09-system-architecture.md` | Components, boundaries and deployment |
| `docs/10-database-design.md` | Logical entities and data relationships |
| `docs/11-api-specification.md` | Initial API contract |
| `docs/12-security-privacy.md` | Security and privacy controls |
| `docs/13-testing-evaluation.md` | Test strategy and quality metrics |
| `docs/14-development-roadmap.md` | Phases and delivery gates |
| `docs/15-business-knowledge-inventory.md` | Organise and approve agency materials |
| `docs/16-implementation-plan.md` | First practical implementation sequence |
| `docs/17-full-functionality-checklist.md` | Milestones and checklist for a complete embeddable sales consultant |
| `docs/18-rebuild-guide.md` | Step-by-step guide to rebuild the current prototype from the starter documentation |
| `docs/19-admin-dashboard-plan.md` | Phased implementation plan for the Admin & Operator Dashboard (`/admin`) |
| `docs/20-sora-studio-expansion-plan.md` | Plan to expand the consultant across all 4 agency divisions |
| `docs/21-whats-new-today.md` | Summary of multi-division updates (Service Catalogue, Profile Extraction, Knowledge & Handoffs) in English and Bangla |
| `docs/22-project-audit-report.md` | Repository audit and documentation reconciliation report |
| `docs/26-master-milestone-tracker.md` | Master 6-milestone tracker, dependencies, acceptance criteria, and outstanding issues |
| `docs/Services_and_Capabilities_v1.md` | Working draft of the 4-division agency service catalogue and commercial rules |
| `docs/decisions/architecture-decisions.md` | Decisions, assumptions and unresolved questions |
| `ai-instructions/*` | AI coding context and engineering rules |
| `.github/skills/image-understanding/SKILL.md` | Copilot guidance for implementing and verifying image understanding |
| `tutorials/START-AGAIN.md` | Teammate onboarding and step-by-step/prompt rebuild tutorials |

## Change control

- Requirements use stable IDs such as `FR-001`, `NFR-001`, `AI-001`.
- Do not silently change a requirement. Propose the change, record the reason and update affected documents.
- Keep secrets out of documentation and source control.
- Mark every feature as `planned`, `in_progress`, `implemented`, `tested`, or `production_ready`.

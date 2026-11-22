# AI Project Context

We are building an AI-powered consultative sales consultant for a multi-division creative, digital marketing, software, and AI agency (Brand & Creative, Digital Growth, Technology & Digital Products, and AI & Automation). Do not hardcode an unconfirmed agency brand name in prompts, code, or official documentation.

The agency serves international clients across different industries. Its working-draft service catalogue (`docs/Services_and_Capabilities_v1.md`) spans branding and UI/UX, digital marketing and paid ads, websites/e-commerce/custom software/CRM/ERP, and AI chatbots/agents/workflow automation. Specific services may only be recommended once marked `approved` in the service catalogue.

Pricing is custom-quoted based on requirements. Do not assume fixed packages or invent prices.

The system should understand a prospect's business, target audience, goals, pain points, desired outcomes, features, integrations, content readiness, budget, timeline and decision process. It should maintain a structured customer profile across turns and recommend a suitable service only when enough evidence exists.

The sales style is consultative and SPIN-inspired: understand situation, explore problems, understand implications and clarify desired outcomes. Ask one useful question at a time. Avoid pressure and premature pitching.

The system is intended to begin with website chat. Future channels may include WhatsApp and email, all using shared backend intelligence and customer state.

Proposed technology: Next.js/TypeScript frontend, Python/FastAPI backend, LangGraph orchestration, LangChain integrations where useful, PostgreSQL, optional pgvector, Docker and provider-neutral model adapters. Hosted inference is the proposed initial default, with optional Ollama/local models for selected tasks.

AI may conduct discovery, summarize, recommend and prepare draft briefs. Humans must approve prices, discounts, final scope, contracts and other commercial commitments.

The `docs/` directory is the canonical detailed specification. If a detail is not specified, mark it as an assumption or ask for clarification; do not silently invent business facts.

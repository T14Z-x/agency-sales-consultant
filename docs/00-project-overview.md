# 00 — Project Overview

## 1. Product definition

The product is an **AI-powered Sales Consultant and Sales Operating System for a website development agency**. It begins as a website chat experience backed by a shared sales-intelligence service.

It helps prospective customers explain their business and goals, discovers their website requirements, identifies problems and constraints, recommends relevant agency services, qualifies opportunities and prepares structured information for human sales staff.

It is more than a question-answering bot. It supports a repeatable consultative sales process.

## 2. Problem being addressed

Prospects often do not know what type of website they need, which features matter, what information a project requires or what affects cost and delivery. A conventional contact form collects too little context; a generic chatbot may answer questions but does not reliably guide discovery or preserve structured requirements.

The system should reduce friction in early sales conversations and improve the quality of handoffs to the agency.

## 3. Primary users

- **Prospective customer:** explores needs, asks questions and decides whether to engage.
- **Sales/operator:** reviews leads, customer profiles, recommendations and draft briefs.
- **Administrator:** maintains service catalogue, approved knowledge, policies, users and integrations.
- **Agency owner/manager:** reviews pipeline, performance, commercial approvals and outcomes.

## 4. Core journey

1. Prospect starts a conversation.
2. AI identifies the broad intent and establishes context.
3. AI discovers business, audience, goals, challenges and constraints.
4. System updates a structured customer profile.
5. System assesses what is known and what remains uncertain.
6. Recommendation engine matches the prospect to one or more approved services.
7. AI explains the recommendation and asks for clarification where needed.
8. System assesses lead fit, buying intent and readiness separately.
9. AI offers a suitable next step: provide more information, schedule a call, request a quote or speak to a human.
10. System prepares a structured sales handoff or draft proposal.
11. Human reviews and approves commercial commitments.
12. Follow-up is performed only through approved channels and permissions.

## 5. Initial service catalogue

- Business websites
- E-commerce websites
- Landing pages
- Custom websites
- Portfolio websites
- Booking websites
- Website redesign
- Website maintenance and SEO
- Custom web applications

The catalogue must distinguish marketing websites from software/web applications. Service names, capabilities and boundaries require an approved catalogue record.

## 6. Product principles

- Customer understanding before pitching.
- Helpful, respectful, consultative conversation.
- One high-value question at a time.
- Evidence-based recommendations.
- Honest uncertainty; no invented facts.
- Structured state, not reliance on chat transcript alone.
- Human approval for commercial commitments.
- Privacy, security and consent by design.
- Modular architecture and replaceable model providers.
- Measure quality, not just conversation volume.

## 7. Initial scope

### In scope for the first release
- Website chat interface.
- Conversation/session management.
- Intent detection and structured information extraction.
- Customer profile creation and updates.
- Discovery question selection.
- Rule-based service recommendation baseline.
- Lead qualification and readiness signals.
- Approved knowledge retrieval.
- Draft sales summary and human handoff.
- Basic operator view of conversations and leads.
- Logging, evaluation and feedback mechanisms.

### Out of scope until explicitly approved
- Autonomous price negotiation.
- Automatic binding quotations or contracts.
- Automatic discounts.
- Automatic payment collection.
- Unsupervised email/WhatsApp outreach.
- Fully autonomous CRM updates with irreversible effects.
- Multi-agency SaaS billing and tenant administration.
- Claims that the AI learns from every conversation automatically.
- Guaranteed project cost or delivery estimates without validated estimation data.

## 8. Success measures

Track separately:
- Profile completeness.
- Requirement extraction accuracy.
- Recommendation relevance.
- Lead fit/qualification.
- Purchase intent/readiness.
- Human handoff quality.
- Qualified-lead conversion.
- Prospect satisfaction.
- Cost and latency per conversation.
- Unsupported-claim and policy-violation rate.

A single opaque “lead score” must not replace these distinct measures.

## 9. Current status

This document defines intended behaviour. It does not certify that any feature is implemented or production-ready.

## Approved operating model

The first product instance serves the owner's agency. SaaS is a future option, not MVP scope. The first customer channel is website chat. WhatsApp and email are later channel adapters. The AI may conduct discovery, recommend services and prepare draft proposals; humans approve commercial commitments. Hosted inference is primary, with local models used selectively after evaluation. Existing business materials require inventory and organisation before they can be trusted as knowledge-base sources.

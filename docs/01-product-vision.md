# 01 — Product Vision and Scope

## Vision

Provide every prospective client with a thoughtful first sales consultation that understands their business, helps them clarify what they need and gives the agency a reliable, structured starting point for a real project discussion.

## Product outcomes

1. Prospects can describe goals in natural language without knowing technical terminology.
2. The system turns conversations into structured, reviewable requirements.
3. Recommendations are traceable to prospect needs and approved agency capabilities.
4. Sales staff receive a useful summary rather than an unstructured transcript alone.
5. The agency can improve its sales process using measurable outcomes.

## User experience principles

- Warm, professional, clear and non-pushy.
- Adapt technical depth to the prospect.
- Explain jargon in plain language.
- Do not force prospects through a rigid questionnaire.
- Ask only the next most useful question.
- Summarise understanding and invite correction.
- Never pretend to be human.
- Make human assistance easy to request.

## User stories

- As a prospect with no clear idea, I want help discovering what kind of website could support my business.
- As a prospect with a clear brief, I want to explain it once and receive a relevant next step.
- As a prospect asking for price, I want to understand what information affects the quote.
- As a sales operator, I want a concise profile, needs summary, recommendation rationale and unresolved questions.
- As an administrator, I want to update services and policies without changing prompts or application code.
- As an owner, I want to see which conversations become qualified opportunities.

## Product boundaries

The AI is an assistant to the agency's sales process, not an authorized contracting entity. The agency remains responsible for the accuracy of its service descriptions, commercial terms and final commitments.

## MVP release goal

Demonstrate a reliable website-chat sales consultation for a limited, approved service catalogue. The MVP should be judged on conversation quality, structured data accuracy, recommendation usefulness and handoff quality—not on the number of agent personas or integrations.

## Assumptions to validate

- Website chat is the first channel.
- Initial use is for the agency's own sales process.
- Human approval is required for final quotations and contractual terms.
- International prospects may use different currencies, time zones and languages.
- The agency will supply approved service information and examples.

See the decision register for unresolved items.

## Approved product decisions

- Initial ownership: the agency's internal sales operation; SaaS may be considered after validation.
- First channel: website chat.
- Later channels: WhatsApp and email, reusing the same backend customer intelligence.
- Autonomy: AI handles discovery, recommendations and draft proposals; humans approve commercial commitments.
- Model strategy: hosted models primarily, local models for selected tasks.
- Business knowledge: existing materials are incomplete/unorganised and must be inventoried and approved before RAG ingestion.

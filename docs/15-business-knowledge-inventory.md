# 15 — Business Knowledge Inventory and Preparation Plan

## Current status

The agency has some existing materials, but they are not yet organised or approved for AI use. Do not ingest an entire folder into RAG without review.

## Inventory categories

| Category | Examples | Audience | Required review |
|---|---|---|---|
| Agency profile | About, positioning, markets, contact details | Public | Owner approval |
| Service catalogue | Service descriptions, deliverables, exclusions | Public/internal | Owner/technical approval |
| Portfolio | Project pages, screenshots, links | Public only if authorized | Permission and factual review |
| Case studies | Client problem, solution, outcomes | Public/internal | Client confidentiality and claims review |
| Process | Discovery, design, development, QA, launch | Public | Owner approval |
| Technology capabilities | Frameworks, CMS, integrations, hosting | Public/internal | Technical approval |
| Pricing methodology | Cost drivers, quote process, estimation rules | Restricted | Owner approval |
| Commercial policies | Revisions, payment, support, warranty, maintenance | Public/restricted | Owner/legal review |
| FAQs | Common prospect questions and approved answers | Public | Owner approval |
| Brand voice | Tone, terminology, preferred phrasing | Internal | Owner approval |
| Legal/privacy | Privacy notice, terms, consent wording | Public | Legal review |
| Escalation | Contact route, business hours, handoff process | Public/internal | Owner approval |

## Inventory record template

For each item record:
- Title and source file/link.
- Category.
- Owner.
- Last updated date.
- Accuracy status: `verified`, `needs_review`, `outdated`, `unknown`.
- Audience: `public`, `internal`, `restricted`.
- Permission status: `approved`, `pending`, `not_approved`.
- Contains personal/client/confidential data? `yes/no/unknown`.
- Can AI use it? `yes/no/after_redaction`.
- Related service(s).
- Required action.

## Preparation workflow

1. Collect the available documents, links and examples into a staging folder.
2. Create an inventory; do not change original source files.
3. Remove duplicates and identify outdated versions.
4. Separate public information from internal or restricted material.
5. Verify service claims, deliverables and exclusions.
6. Obtain permission for client names, screenshots, logos and case-study outcomes.
7. Have the owner approve customer-facing wording.
8. Convert approved content into structured source documents.
9. Add version, owner, approval date and review date.
10. Only then ingest approved documents into the knowledge base.

## Minimum useful knowledge pack for MVP

- Agency overview.
- Approved descriptions for each offered service.
- Scope boundaries and common exclusions.
- Discovery and delivery process.
- Portfolio entries that may be shared publicly.
- FAQ and approved answers.
- Quote-request process and pricing factors (not necessarily actual prices).
- Human contact and escalation instructions.
- Privacy notice and consent language.

## Safety rule

If a fact is not in an approved source, the AI must not present it as an agency fact. It should say it needs confirmation or route the question to a human.

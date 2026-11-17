# 07 — Service Recommendation Engine

## Objective

Map validated customer needs to one or more agency services, explain the evidence and expose uncertainty. The engine must not convert a rough match into a final scope or quote.

## Inputs

- Structured customer profile.
- Explicit user request and corrections.
- Approved service catalogue.
- Capability constraints and exclusions.
- Relevant approved case studies, if available.
- Confidence/provenance of facts.

## Recommendation output

```json
{
  "status": "needs_discovery",
  "recommended_services": [
    {
      "service_id": "ecommerce_website",
      "reason": "The prospect needs a product catalogue and online checkout.",
      "supporting_facts": ["required_features: product catalogue", "website_goal: online sales"],
      "assumptions": [],
      "confidence": "medium"
    }
  ],
  "complexity": {
    "level": "unknown",
    "factors": [],
    "requires_technical_review": true
  },
  "missing_information": ["payment provider", "shipping rules"],
  "pricing": null,
  "delivery_estimate": null,
  "requires_human_review": true
}
```

This is an illustrative contract, not a guarantee of current implementation.

## Matching principles

- Explicit, confirmed requirements outweigh weak keyword matches.
- Match desired outcome and workflow, not just industry.
- Distinguish a content website from a transactional website and a custom application.
- Support multiple services when a combined engagement is genuinely needed.
- Do not recommend a service solely because its name appears in a negated statement or competitor comparison.
- Detect uncertainty and ask a question instead of forcing a match.
- Explain why alternatives were not selected only when useful.

## Service matching examples

- Company profile, services, contact and credibility → business website.
- Product catalogue, cart and checkout → e-commerce.
- One campaign/offer and a focused conversion action → landing page.
- Work samples, galleries and biography → portfolio.
- Availability, time slots and reservations → booking website.
- Accounts, permissions, dashboards and complex data workflows → custom web application.
- Existing site with UX/brand/performance issues → redesign.
- Existing site needing updates, backups, monitoring or ongoing SEO → maintenance/SEO.

## Complexity assessment

Potential factors:
- User accounts and role permissions.
- Payments and financial workflows.
- External integrations.
- Custom business logic/workflows.
- Booking/resource scheduling.
- Data migration.
- Multilingual requirements.
- Large catalogue/content volume.
- Security, privacy or regulatory constraints.
- Multiple user types or administrative interfaces.
- Performance/availability requirements.

Complexity should be `low`, `medium`, `high` or `unknown`, with reasons. The initial factor weights must be calibrated using real project data. Complexity is not a price or delivery estimate.

## Recommendation gates

- `needs_discovery`: critical unknowns prevent a useful recommendation.
- `draft_recommendation`: preliminary service fit is supported.
- `technical_review_required`: application complexity, integrations or risk require a specialist.
- `human_review_required`: quote, commitment or non-standard scope requires approval.

## Prohibited behaviour

- No fabricated pricing.
- No fabricated delivery estimates.
- No unsupported claims about agency experience.
- No promise that a feature is supported before checking capability catalogue.
- No claim that a recommendation is final scope.

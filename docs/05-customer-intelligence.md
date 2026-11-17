# 05 — Customer Intelligence and Data Model

## Purpose

Turn conversation into a durable, reviewable representation of the prospect's business, needs, constraints and buying context.

## Customer profile fields

| Field | Type | Description |
|---|---|---|
| `industry` | string | Industry or sector |
| `business_type` | string | Business model/category |
| `business_size` | enum/string | Solo, small, medium, large, unknown |
| `target_audience` | text | Intended customers/users |
| `target_geographies` | string[] | Markets/countries served |
| `current_website` | string/null | URL or description; do not probe without permission |
| `current_platform` | string/null | Known platform/CMS |
| `website_goal` | string[] | Enquiries, sales, booking, credibility, information, etc. |
| `website_type` | enum/string | Candidate solution type |
| `required_features` | string[] | Requested capabilities |
| `required_pages` | string[] | Known page requirements |
| `integrations` | string[] | Third-party systems |
| `content_assets` | string[] | Copy, images, video, product data, brand assets |
| `design_preferences` | text/null | Style and brand direction |
| `current_challenges` | string[] | Existing problems |
| `desired_outcomes` | string[] | Outcomes the prospect values |
| `platform_preference` | string/null | Preferred platform/technology if any |
| `budget_range` | object/null | Amount/range plus currency and source |
| `currency` | string/null | ISO currency code where known |
| `timeline` | object/null | Desired date, flexibility and reason |
| `decision_role` | string/null | Contact's role in decision |
| `decision_process` | text/null | Other stakeholders/approval process |
| `preferred_communication_style` | string/null | Concise, detailed, technical, etc. |
| `urgency` | enum/string | Low, normal, high, unknown |
| `consent_status` | object | Consent purpose, state, timestamp and source |

This is an extensible logical model, not a final SQL schema. Avoid collecting sensitive personal data unless necessary and lawful.

## Fact provenance

For important extracted values, retain:
- normalized value
- evidence text or message ID
- confidence score or confidence band
- source type
- extraction timestamp
- confirmation state
- last updated timestamp

Prefer evidence references over copying excessive transcript text into profile fields.

## Merge rules

- New evidence may fill an empty field.
- Conflicting evidence must be flagged; do not silently overwrite a confirmed value.
- More recent explicit correction from the prospect normally supersedes earlier prospect-provided information.
- Operator-confirmed facts should be distinguishable from model-extracted facts.
- Lists should be deduplicated after normalization without losing meaningful distinctions.
- Unknown remains unknown; never fill gaps with demographic assumptions.

## Separate intelligence dimensions

Do not collapse these into one score:

1. **Profile completeness:** how much relevant information is known.
2. **Lead fit:** how well the opportunity matches agency capabilities and business priorities.
3. **Purchase intent:** evidence that the prospect is considering a buying action.
4. **Readiness:** whether enough scope information exists for a useful next step.
5. **Recommendation confidence:** strength of evidence for the proposed service.

Each score must have a defined formula, explainable inputs and an `unknown`/insufficient-data state.

## Initial intent/readiness signals

Possible evidence:
- Requests a quote or proposal.
- Provides budget/timeline.
- Asks about process or next steps.
- Identifies decision authority.
- Requests a meeting.
- Shares detailed requirements.

Signals are not proof of intent. Store evidence and avoid treating one keyword as a reliable score.

## Profile summary format

A sales-ready summary should contain:
- Business and audience.
- Primary goal.
- Current situation and pain points.
- Requested/candidate solution.
- Required features and integrations.
- Budget and timeline (if volunteered/confirmed).
- Decision process (if known).
- Recommended service and rationale.
- Missing information and risks.
- Suggested next action.

## Data lifecycle

Define collection, use, retention, correction, export and deletion rules in `12-security-privacy.md`. A profile must be traceable to its source and correctable by authorized staff.

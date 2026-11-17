# 06 — Sales Workflow and State Machine

## Workflow principle

A prospect does not have to move through every stage linearly. The state machine guides the system but must allow natural conversation and backtracking.

## Suggested stages

1. `new`: session created; no meaningful context yet.
2. `engaging`: greeting and intent identification.
3. `discovery`: learning business, audience, goals and current situation.
4. `diagnosing`: exploring problems, implications and desired outcomes.
5. `scoping`: collecting features, content, integrations, constraints and complexity.
6. `recommendation_ready`: enough evidence for a preliminary service recommendation.
7. `recommendation_shared`: recommendation explained and prospect feedback captured.
8. `qualification`: fit, intent, budget/timeline context and decision process assessed.
9. `next_step`: quote request, consultation, brief completion or human contact.
10. `human_review`: operator action required.
11. `proposal_in_progress`: draft scope/brief prepared; not yet an approved quote.
12. `won`, `lost`, `nurture`, `closed`: outcome states managed by authorized business process.

## Transition examples

- `engaging` → `discovery` when a business need is identified.
- `discovery` → `diagnosing` when initial situation is understood.
- `diagnosing` → `scoping` when desired outcome is clear enough to discuss solution requirements.
- `scoping` → `recommendation_ready` when critical information is sufficient.
- Any stage → `human_review` on explicit human request or escalation trigger.
- `recommendation_shared` → `discovery` if the prospect corrects assumptions or changes goals.
- Any active stage → `closed` when the prospect asks to stop, subject to data retention obligations.

## State data

Store:
- current stage
- previous stage
- reason for transition
- triggering evidence
- timestamp
- actor (`system`, `assistant`, `operator`)
- workflow version

## Discovery question selection

Select the next question based on:
- Relevance to current intent.
- Impact on service selection or scope.
- Whether the information is already known.
- Prospect's willingness and conversational context.
- Risk of making an unsupported recommendation.

Prioritize high-impact unknowns. Avoid asking budget too early unless the prospect raises it or it is necessary to guide scope.

## Lead qualification

Keep distinct dimensions:
- Agency fit: capabilities, service fit, geography and operational fit.
- Opportunity quality: clarity, value potential and scope.
- Buying intent: evidence of active purchase consideration.
- Readiness: next-step completeness.

Do not create thresholds until the agency defines its ideal customer profile and historical data.

## Handoff payload

Include:
- prospect/contact details with consent status
- transcript reference
- structured profile
- concise summary
- recommendation and rationale
- confidence/unknowns
- budget/timeline as stated
- requested next step
- escalation reason
- operator actions needed

## Follow-up policy

Follow-ups require:
- approved channel,
- valid consent/legal basis,
- configured frequency and quiet hours,
- opt-out handling,
- message review rules,
- idempotency and delivery status.

No automated outreach is enabled by this initial specification.

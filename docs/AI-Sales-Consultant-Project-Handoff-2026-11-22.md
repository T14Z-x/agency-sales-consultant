# AI Sales Consultant --- Project Handoff & Current Working State

**Last updated:** 22 November 2026\
**Purpose:** Preserve the project context and exact next steps so work
can resume if the ChatGPT conversation is lost.

------------------------------------------------------------------------

## 1. Project overview

We are building an **AI Sales Consultant / Sales Operating System** for
an agency. It is more than an FAQ chatbot: it should discover prospect
needs, qualify leads, recommend relevant services, retain structured
customer context, draft project briefs/proposals, handle objections
within approved rules, and hand off to humans.

AI may conduct discovery, make recommendations, and prepare drafts. A
human must approve final prices, discounts, final scope, contracts,
legal commitments, and other commercial promises.

### Agency divisions

1.  Brand & Creative
2.  Digital Growth
3.  Technology & Digital Products
4.  AI & Automation

**The agency brand name is undecided. Do not invent or use a company
name.**

### Product direction

-   Initial channel: website chat.
-   Later channels: WhatsApp and email.
-   Agency-first ownership; SaaS may be considered later.
-   Hosted AI models first; local models may be considered for selected
    tasks later.
-   Business knowledge preparation is intentionally deferred. Do not
    invent service details, pricing, case studies, portfolio claims, or
    final proposals.

## 2. Technical direction

Intended architecture: - Frontend: Next.js, React, TypeScript. -
Backend: Python, FastAPI. - Database: PostgreSQL. - Local development:
Ubuntu Linux and VS Code. - Containers: Docker. - AI provider: currently
Gemini.

Keep changes incremental. Avoid unnecessary dependencies, microservices,
Redis, Celery, or a vector database unless a concrete requirement
justifies them. Older documentation mentions future options such as
LangGraph, Ollama, and pgvector; these are not all implemented.
Distinguish documented plans from actual code.

## 3. Milestones

The project tracker defines: 1. M1 --- Foundation & Bilingual Multimodal
Chat 2. M2 --- Multi-Division Sales Intelligence 3. M3 --- Knowledge,
Handoffs & Admin Operations 4. M4 --- Security, Privacy & Pre-Launch
Hardening 5. M5 --- Evaluation & Multilingual Quality 6. M6 ---
Production Deployment & Embeddable Widget

Key project documentation: - `docs/22-project-audit-report.md` -
`docs/26-master-milestone-tracker.md` -
`docs/17-full-functionality-checklist.md` -
`docs/19-admin-dashboard-plan.md` -
`docs/Services_and_Capabilities_v1.md`

Use current repository versions as the source of truth. This handoff is
a snapshot, not a replacement for the tracker.

## 4. Work previously reported by the IDE Agent

These are implementation reports, not an independent audit by ChatGPT.

### ISS-01 --- Duplicate route cleanup

-   Removed duplicate route blocks for selected knowledge and handoff
    endpoints.
-   Added regression tests.
-   Agent reported 46 backend tests passing at that stage.

### M4.1 --- Visitor session authentication

-   Added visitor-session storage and token-hash handling.
-   Public conversation endpoints and attachments are protected by
    visitor sessions.
-   Uses an HttpOnly cookie, secure settings in production, and a
    seven-day TTL.
-   Added origin/referrer protections and session rotation/revocation.
-   Agent reported 56 backend tests passing after hardening.
-   Remaining validation: PostgreSQL staging concurrency and later
    cross-domain widget considerations.

### M4.2 --- Rate limiting and AI spending controls

-   Added rate-limit counters/events and AI usage logs.
-   Added daily, monthly, and per-session usage controls and
    reservations.
-   Added admin usage summary/settings endpoints and an admin usage
    page.
-   Agent reported 62 backend tests passing, plus lint/build checks at
    that stage.
-   **Production safeguard:** AI spending protection must remain
    enabled. Verified Gemini input/output pricing must be configured
    before production. Local `.env` had spending protection disabled
    because pricing was not configured; do not carry that setting into
    production.

### M4.3 --- Privacy and retention

-   Added privacy/retention workflows, visitor export, conditional
    deletion, admin privacy operations, and retention controls.
-   Intended retention periods: orphan uploads 24 hours; expired
    sessions 30 days; inactive conversations 180 days, subject to active
    lead/handoff and privacy exclusions.
-   Active leads/handoffs must not be automatically deleted.
-   Agent reported 66 backend tests passing at that stage.
-   A later review identified concerns not to assume fixed without a
    later report:
    1.  Withdrawal of `chat_ai_processing` consent was recorded but
        might not be enforced before Gemini calls.
    2.  File deletion could commit the database change before unlinking
        the file; an unlink failure could leave an orphan that normal
        retention cannot rediscover.
    3.  Admin privacy request status transitions and unlink failure
        handling needed hardening.
-   Revisit these findings before production.

### ISS-06 --- Prompt Manager

-   Added prompt versioning, validation, preview/test, approval,
    publish, rollback, and admin UI.
-   Protected core rules remain code-controlled; editable layers handle
    personality, sales strategy, language, and business context.
-   Admin can manage prompts; Operator is read-only.
-   Mandatory human-approval triggers must not be removable or disabled
    by prompt editing.
-   Agent reported 81 backend tests passing after concurrency-related
    hardening, plus lint/build checks.
-   Remaining validation: PostgreSQL staging concurrency and frontend
    E2E coverage. SQLite API contention under concurrent publishing was
    noted as a concern; PostgreSQL is intended for production.

### ISS-07 --- Admin User Management

-   Added admin user listing, creation, editing,
    activation/deactivation, password reset, session revocation, and
    forced password change.
-   Admin-only access is enforced by backend authorization.
-   Temporary passwords are hashed with Argon2 and must be changed by
    the user.
-   Forced password change is enforced server-side.
-   Frontend `/admin/users` page and forced-password-change gate were
    added.
-   Self-demotion/deactivation and self reset/revoke actions are
    guarded.
-   Mid-session 401 handling redirects to login.
-   Agent reported 85 backend tests passing after backend hardening,
    plus frontend lint/build checks.
-   Remaining validation: PostgreSQL concurrency and browser E2E tests.

### ISS-08 --- Frontend testing infrastructure (Phase 1)

-   Added Vitest and React Testing Library infrastructure.
-   Pinned dependencies: `vitest@2.1.9`, `@vitejs/plugin-react@4.3.4`,
    `jsdom@25.0.1`, `@testing-library/react@16.1.0`,
    `@testing-library/jest-dom@6.6.3`,
    `@testing-library/user-event@14.5.2`.
-   Added `frontend/vitest.config.ts`, `frontend/vitest.setup.ts`, and
    `frontend/tests/unit/smoke.test.tsx`.
-   Added `test:unit` and `test:unit:watch` scripts.
-   Agent reported the smoke test, lint, and frontend build passing.
-   Committed locally on `feature/m3-admin-operations`:
    -   Commit: `193518b`
    -   Message: `test: add frontend unit testing infrastructure`
-   Do not assume it has been pushed unless Git confirms it.

## 5. Exact stopping point --- ISS-08 Phase 2

We began adding frontend unit/component tests for authentication, admin
user management, Prompt Manager, and shared admin utilities.

Four new files currently exist as **untracked files**: -
`frontend/tests/unit/admin-auth.test.tsx` -
`frontend/tests/unit/admin-lib.test.ts` -
`frontend/tests/unit/admin-prompts.test.tsx` -
`frontend/tests/unit/admin-users.test.tsx`

The IDE Agent reviewed these and reported **13 tests total**:

  -----------------------------------------------------------------------
  File                                Reported coverage
  ----------------------------------- -----------------------------------
  `admin-lib.test.ts`                 `adminFetch` credentials and
                                      headers, structured `AdminApiError`
                                      parsing, fallback errors,
                                      `formatTimestamp`

  `admin-auth.test.tsx`               Login success/failure, 401
                                      redirect, forced password-change
                                      gate, Operator navigation
                                      restrictions

  `admin-users.test.tsx`              Operator access restriction, Admin
                                      user list/actions, create flow, 409
                                      conflict persistence, 401 redirect

  `admin-prompts.test.tsx`            Operator read-only behavior, Admin
                                      preview behavior, rollback conflict
  -----------------------------------------------------------------------

The first test run was interrupted. The agent identified these
issues: 1. In `admin-users.test.tsx`,
`getByLabelText('Temporary Password')` may match both Temporary Password
and Confirm Temporary Password. Use an exact accessible-name match. 2.
Some error-banner assertions in `admin-users.test.tsx` and
`admin-prompts.test.tsx` may run before asynchronous `loadAll()`
refreshes finish. Wait for refresh to settle before asserting. 3.
Authentication coverage was missing useful cases: - Normal logout. -
Logout while password change is required. - Incorrect current
password. - Minimum ten-character password validation. -
Duplicate-submit prevention. - Login page behavior without an
unnecessary `/auth/me` request. - Empty login submission. - Operator
forced-password-change behavior.

A scoped correction task was started. The latest screenshot showed the
IDE Agent running:

``` bash
npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx
```

The laptop became hot and its fans accelerated. The user chose to stop
for the day.

### Last confirmed Git state

The last visible `git status --short` showed exactly:

``` text
?? frontend/tests/unit/admin-auth.test.tsx
?? frontend/tests/unit/admin-lib.test.ts
?? frontend/tests/unit/admin-prompts.test.tsx
?? frontend/tests/unit/admin-users.test.tsx
```

The IDE Agent was still running the targeted authentication test when
the screenshot was taken. The final result is **unknown**.

**Do not assume the correction task completed. Do not assume tests
pass.**

### Next steps when resuming

1.  Confirm the IDE Agent/background task is fully stopped.

2.  Check `git status --short` and confirm the four test files are still
    present.

3.  Read the agent's final report if it completed after the screenshot.
    Otherwise inspect the four test files and apply the small
    corrections above.

4.  Run only the targeted authentication test first:

    ``` bash
    npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx
    ```

5.  If it passes, run the four files together:

    ``` bash
    npm --prefix frontend run test:unit -- tests/unit/admin-auth.test.tsx tests/unit/admin-lib.test.ts tests/unit/admin-prompts.test.tsx tests/unit/admin-users.test.tsx
    ```

6.  Review the diff. Do not change production code unless a test reveals
    a real production defect and the task is explicitly expanded.

7.  If tests pass and the diff is appropriate, commit the four test
    files on `feature/m3-admin-operations`.

8.  Push the feature branch only after confirming the commit and branch.

9.  Do not merge into `main` as part of this task.

If the laptop heats up again, stop the running task. Hardware comfort
and safety take priority over completing tests.

## 6. Git and branch rules

-   Working branch: `feature/m3-admin-operations`.
-   Keep work on this feature branch.
-   Keep `main` untouched until review and CI are satisfactory.
-   Frontend test infrastructure commit `193518b` was reported as
    committed locally.
-   The four ISS-08 Phase 2 test files were untracked at the last
    confirmed status.
-   Do not stage, commit, or push failing/incomplete tests just to
    finish a session.
-   Before committing, inspect `git status --short` and `git diff`.
-   After committing, verify with `git log -1` and check the working
    tree.
-   Do not assume a push succeeded without checking Git output.

## 7. Working preferences

-   Work in small, clearly scoped phases.
-   Prefer one focused IDE Agent task at a time.
-   Ask the agent to inspect only relevant files and avoid broad
    repository scans.
-   Avoid parallel heavy tasks and repeated production builds.
-   Run targeted tests first, then the smallest useful broader test set.
-   The user works on Ubuntu Linux with VS Code.
-   The laptop can heat up and its fans can become loud during broad
    scans, tests, or builds. Keep tasks lightweight and stop promptly if
    it heats up.
-   Explain technical steps simply and practically.
-   Do not claim code has been independently verified unless it has
    actually been inspected or tested.
-   When describing implementation status based on IDE Agent reports,
    say the agent reported it.
-   Do not invent business information, service details, prices, case
    studies, or an agency name.

## 8. Business knowledge intentionally deferred

The business knowledge package has not yet been finalized. It should
eventually include: - Business profile, positioning, mission, and
vision. - Ideal customer profiles and differentiators. - Approved
service catalogue for the four divisions. - Deliverables, exclusions,
requirements, process, and timelines. - Pricing and commercial rules. -
Sales qualification and handoff rules. - Approved case studies,
portfolio, and testimonials. - Delivery and operational constraints.

Until it is prepared and approved: - Do not invent missing business
facts. - Do not publish final pricing or quotation logic. - Do not
generate final client proposals as if the information were approved. -
Keep proposal-management work dependent on approved business knowledge
deferred.

## 9. Message to start a new ChatGPT conversation

Upload this file or point ChatGPT to it, then say:

> Continue the AI Sales Consultant project from this handoff document.
> First, read the current project files and check the exact Git state.
> We stopped during ISS-08 Phase 2 because the laptop was heating up.
> Four frontend test files were untracked, and the targeted
> authentication test was still running when we stopped. Do not assume
> it passed. Help me resume with small, low-load steps, starting by
> confirming the background task has stopped and checking the test
> results. Keep all work on `feature/m3-admin-operations`, and do not
> push or merge until the tests and diff are reviewed.

------------------------------------------------------------------------

**End of handoff.**

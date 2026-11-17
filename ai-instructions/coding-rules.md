# Coding Rules

1. Use TypeScript for frontend code and Python for backend code.
2. Prefer clear modules, typed interfaces and explicit boundaries.
3. Keep domain logic independent of model-provider SDKs.
4. Keep deterministic business rules outside prompts.
5. Validate every external request and every structured model response.
6. Use database migrations for schema changes.
7. Keep secrets in environment variables or a secrets manager.
8. Never commit `.env` files containing secrets.
9. Add tests for business logic, API routes, workflow transitions and failure paths.
10. Preserve correct user/assistant/tool roles in conversation history.
11. Store factual summaries and provenance, not hidden chain-of-thought.
12. Add authorization checks to every protected operation.
13. Make external actions idempotent and auditable.
14. Add timeouts and bounded retries to provider and integration calls.
15. Do not log sensitive data unnecessarily.
16. Do not claim tests pass unless they were actually executed.
17. Update docs and requirement statuses after implementation.
18. Avoid adding infrastructure without a concrete requirement.

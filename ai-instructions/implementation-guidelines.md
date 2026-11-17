# Implementation Guidelines

## Before coding
- Read `AGENTS.md`, `README.md` and relevant specification files.
- Identify requirement IDs and acceptance criteria.
- Inspect existing code and tests.
- Report assumptions and dependencies.

## During coding
- Implement the smallest coherent vertical slice.
- Use typed schemas for API and workflow state.
- Separate extraction, assessment, recommendation and response generation.
- Keep model prompts versioned and testable.
- Treat model output as untrusted until validated.
- Make state updates deterministic and traceable.
- Keep tool access allowlisted and permission-checked.

## After coding
- Add/update unit, integration and evaluation tests.
- Run formatting, lint, type checks and tests available in the repository.
- Report exact commands and results.
- Update documentation and status.
- List known limitations, risks and next steps.

## Do not
- Build autonomous multi-agent complexity without a demonstrated need.
- Add autonomous quote, discount, contract or payment authority.
- fabricate business knowledge, pricing, case studies or delivery commitments.
- Assume all LLM providers support the same structured output or tool calling.
- Treat a prototype as production-ready.

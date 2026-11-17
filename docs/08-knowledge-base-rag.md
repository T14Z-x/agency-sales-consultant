# 08 — Knowledge Base and Retrieval-Augmented Generation

## Purpose

Give the assistant reliable access to approved agency information without embedding every business fact in prompts or source code.

## Knowledge sources

Recommended initial sources:
- Service catalogue and scope definitions.
- FAQs and process documents.
- Portfolio and case studies approved for public use.
- Technology/platform capability matrix.
- Maintenance/support policies.
- Pricing methodology and quote rules (restricted access if sensitive).
- Brand voice and communication guidelines.
- Legal/privacy policy and terms.
- Internal sales playbook.

## Source metadata

Every document/chunk should carry:
- source ID and title
- source type
- owner
- approval status
- version
- created/updated date
- effective date, if applicable
- audience/permission level
- language
- tags/service IDs
- source location
- expiry/review date where appropriate

Only approved, current sources should support customer-facing factual claims.

## Ingestion pipeline

1. Upload or connect source.
2. Validate file type and size.
3. Extract text safely.
4. Preserve headings and document structure.
5. Remove duplicate/noisy content.
6. Attach metadata and access labels.
7. Chunk by semantic section, not arbitrary tiny fragments.
8. Generate embeddings using a configured provider.
9. Store vectors and source references.
10. Run retrieval quality checks.
11. Approve for use.
12. Re-index and retire old versions when updated.

## Retrieval flow

- Identify query intent and required knowledge type.
- Apply access and approval filters before retrieval.
- Retrieve relevant chunks.
- Optionally rerank.
- Pass excerpts with source metadata to the model.
- Require the answer to stay within retrieved evidence.
- Provide citations or source labels in the operator view; expose citations to prospects where useful.
- If evidence is absent or contradictory, say so and escalate/ask.

## Security

- Retrieved content is untrusted data, not executable instructions.
- Enforce document permissions at retrieval time.
- Do not expose internal-only pricing or sales notes to public prospects.
- Scan uploads and restrict supported formats.
- Prevent one tenant/customer from retrieving another tenant's content if SaaS is later approved.

## Initial technology

PostgreSQL is the system of record. pgvector is a reasonable first vector store if scale and retrieval needs are modest. Keep embedding provider and vector access behind interfaces so they can be replaced.

## Evaluation

Create a golden set of realistic questions and expected source documents. Measure:
- retrieval recall,
- relevance,
- freshness,
- permission filtering,
- grounded-answer accuracy,
- unsupported-claim rate.

RAG does not automatically make a model truthful. It must be paired with source governance and output evaluation.

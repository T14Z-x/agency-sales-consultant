# Contributing

## Before making a change

- Read [the project overview](docs/00-project-overview.md), the relevant product requirements, and [the architecture decisions](docs/decisions/architecture-decisions.md).
- Keep behavior consistent with the product's consultative-sales and commercial-safety requirements.
- Update directly related documentation when behavior or implementation status changes.

## Local checks

Backend:

```bash
cd backend
python -m pip install -r requirements.txt
python -m pytest -q
```

Frontend:

```bash
cd frontend
npm ci
npm run build
```

The GitHub Actions workflow runs these backend tests and the frontend production build on pushes and pull requests to `main`.

## Security and privacy

- Never commit `.env` files, API keys, database dumps, or prospect conversations.
- Use synthetic data for tests and provider experiments unless data-processing and privacy requirements have been reviewed.
- Do not add a commercial commitment, external action, or provider capability without updating its requirements and tests.
- Report security issues using the private process in [SECURITY.md](SECURITY.md).

## Pull requests

- Keep changes focused and explain the user-visible behavior and any operational impact.
- Include relevant tests and documentation.
- Report the exact commands run and their results.
- Do not describe the prototype as production-ready unless the documented release gates are met.

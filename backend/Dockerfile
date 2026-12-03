# Multi-stage production Dockerfile for the AI Sales Consultant FastAPI backend.
# Build from the repository root so root-level prompts/ are included cleanly:
#   docker build -f backend/Dockerfile -t ai-sales-backend:local .

# ---------------------------------------------------------------------------
# Stage 1: Build isolated virtual environment with production dependencies only
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /build

RUN python -m venv /opt/venv

COPY backend/requirements.txt ./requirements.txt
RUN /opt/venv/bin/pip install --no-cache-dir -r requirements.txt

# ---------------------------------------------------------------------------
# Stage 2: Minimal non-root runtime image (read-only code & venv, writable uploads)
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    UPLOAD_DIR="/app/uploads" \
    UVICORN_HOST="0.0.0.0" \
    UVICORN_PORT="8000" \
    UVICORN_WORKERS="2" \
    UVICORN_TIMEOUT_GRACEFUL_SHUTDOWN="30"

RUN groupadd --system --gid 10001 appuser \
    && useradd --system --uid 10001 --gid appuser --no-create-home --shell /usr/sbin/nologin appuser \
    && mkdir -p /app/backend /app/prompts /app/uploads \
    && chown root:root /app /app/backend /app/prompts \
    && chmod 0755 /app /app/backend /app/prompts \
    && chown appuser:appuser /app/uploads \
    && chmod 0750 /app/uploads

WORKDIR /app/backend

COPY --from=builder --chown=root:root /opt/venv /opt/venv
COPY --chown=root:root backend/app ./app
COPY --chown=root:root backend/migrations ./migrations
COPY --chown=root:root backend/run_migrations.py ./run_migrations.py
COPY --chown=root:root backend/run_retention.py ./run_retention.py
COPY --chown=root:root backend/create_admin.py ./create_admin.py
COPY --chown=root:root prompts/human.md /app/prompts/human.md
COPY --chown=root:root prompts/classic.md /app/prompts/classic.md

RUN chmod -R a+rX,go-w /opt/venv /app/backend /app/prompts

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "import urllib.request, sys; r = urllib.request.urlopen('http://127.0.0.1:8000/ready', timeout=3); sys.exit(0 if r.status == 200 else 1)"]

CMD ["sh", "-c", "exec uvicorn app.main:app --host \"${UVICORN_HOST}\" --port \"${UVICORN_PORT}\" --workers \"${UVICORN_WORKERS}\" --timeout-graceful-shutdown \"${UVICORN_TIMEOUT_GRACEFUL_SHUTDOWN}\""]

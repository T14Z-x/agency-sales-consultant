#!/usr/bin/env bash
set -euo pipefail

# Phase 2C-1: Local Real-Backend Integration Runner
# Strictly targets disposable PostgreSQL 16 on 127.0.0.1:5433/ai_sales_test,
# isolated FastAPI on 127.0.0.1:8001, and isolated Next.js on 127.0.0.1:3002.
# NEVER touches port 5432 or live Gemini.

export DATABASE_URL="postgresql+psycopg://test_app:test_app@127.0.0.1:5433/ai_sales_test"
export UPLOAD_DIR="/tmp/ai_sales_e2e_uploads"
export LLM_API_KEY=""
export ALLOWED_ORIGINS="http://127.0.0.1:3002"
export AI_SPENDING_PROTECTION_ENABLED="true"
export LLM_INPUT_COST_PER_1M_TOKENS="0.10"
export LLM_OUTPUT_COST_PER_1M_TOKENS="0.40"
export E2E_LIVE_API_URL="http://127.0.0.1:8001"

# 1. Verify isolated test database on port 5433 is reachable before proceeding.
if ! ss -ltn | grep -q ":5433\b"; then
  echo "ERROR: Disposable PostgreSQL 16 test database is not listening on 127.0.0.1:5433."
  echo "Start it first with: sudo docker compose -f docker-compose.test.yml up -d --wait"
  exit 1
fi

# 2. Prepare isolated test DB (validates 127.0.0.1:5433/ai_sales_test, runs migrations x2, seeds synthetic users).
PYTHONPATH=backend ./.venv/bin/python backend/tests/prepare_live_e2e_db.py

# 3. Start isolated FastAPI server on port 8001 using guarded stubbed ASGI wrapper.
PYTHONPATH=backend ./.venv/bin/python -m uvicorn tests.live_e2e_app:app \
  --app-dir backend \
  --host 127.0.0.1 \
  --port 8001 \
  > /tmp/ai_sales_e2e_uvicorn.log 2>&1 &
UVICORN_PID=$!

cleanup() {
  if kill -0 "$UVICORN_PID" 2>/dev/null; then
    kill "$UVICORN_PID" 2>/dev/null || true
    wait "$UVICORN_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT

# Wait for /ready == 200 on port 8001.
for _ in $(seq 1 30); do
  if curl -sf http://127.0.0.1:8001/ready > /dev/null; then
    break
  fi
  sleep 0.5
done

curl -sf http://127.0.0.1:8001/ready > /dev/null || {
  echo "ERROR: Isolated FastAPI on 127.0.0.1:8001 failed readiness check."
  exit 1
}

# 4. Run real-backend Playwright integration tests (Next.js on 127.0.0.1:3002 -> FastAPI 8001 -> PG 5433).
npm --prefix frontend run test:e2e:live

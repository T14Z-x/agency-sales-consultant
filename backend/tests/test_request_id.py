"""Isolated unit and ASGI tests for Phase 3D-2 request ID propagation and logging."""

from __future__ import annotations

import asyncio
import io
import json
import logging
import re

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
import httpx
import pytest
from sqlalchemy.exc import OperationalError

from app import main as main_module
from app.config import Settings
from app.database import get_db
from app.logging_config import UVICORN_LOGGERS, configure_logging
from app.request_context import (
    REQUEST_ID_HEADER,
    get_request_id,
    is_valid_request_id,
    reset_request_id,
    resolve_request_id,
    set_request_id,
)
from app.request_id_middleware import RequestIDMiddleware

UUID_HEX_RE = re.compile(r"^[0-9a-f]{32}$")


@pytest.fixture(autouse=True)
def _restore_logging_state():
    """Keep logging configuration changes isolated to each test."""
    root = logging.getLogger()
    prev_root_level = root.level
    prev_root_handlers = list(root.handlers)
    prev_uvicorn = {
        name: (
            logging.getLogger(name).level,
            list(logging.getLogger(name).handlers),
            logging.getLogger(name).propagate,
        )
        for name in UVICORN_LOGGERS
    }
    try:
        yield
    finally:
        root.setLevel(prev_root_level)
        root.handlers[:] = prev_root_handlers
        for name, (level, handlers, propagate) in prev_uvicorn.items():
            uv_logger = logging.getLogger(name)
            uv_logger.setLevel(level)
            uv_logger.handlers[:] = handlers
            uv_logger.propagate = propagate
        assert get_request_id() is None


def _make_isolated_app() -> FastAPI:
    """Create a standalone FastAPI app wrapped with RequestIDMiddleware outside ServerErrorMiddleware."""

    class _TestFastAPI(FastAPI):
        def build_middleware_stack(self):
            return RequestIDMiddleware(super().build_middleware_stack())

    test_app = _TestFastAPI()
    test_logger = logging.getLogger("app.test_request_id")

    @test_app.get("/ok")
    async def ok_endpoint(request: Request):
        test_logger.info("inside ok endpoint", extra={"event": "test_inside_ok"})
        return {
            "state_request_id": request.state.request_id,
            "ctx_request_id": get_request_id(),
        }

    @test_app.get("/slow/{item}")
    async def slow_endpoint(item: str):
        first_id = get_request_id()
        await asyncio.sleep(0.02)
        second_id = get_request_id()
        test_logger.info("inside slow endpoint", extra={"event": "test_inside_slow"})
        return {
            "item": item,
            "first_id": first_id,
            "second_id": second_id,
        }

    @test_app.get("/crash")
    async def crash_endpoint():
        test_logger.warning("about to crash", extra={"event": "test_before_crash"})
        raise RuntimeError("sensitive unhandled boom detail")

    return test_app


# ---------------------------------------------------------------------------
# 1. Validation & generation rules
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "valid_id",
    [
        "a",
        "req-12345",
        "trace_01.AB-cd",
        "A" * 64,
    ],
)
def test_valid_client_request_ids_are_accepted_and_echoed(valid_id: str):
    assert is_valid_request_id(valid_id) is True
    assert resolve_request_id(valid_id) == valid_id

    with TestClient(main_module.app) as client:
        res = client.get("/health", headers={REQUEST_ID_HEADER: valid_id})
        assert res.status_code == 200
        assert res.headers.get(REQUEST_ID_HEADER) == valid_id


def test_missing_request_id_generates_server_uuid():
    with TestClient(main_module.app) as client:
        res = client.get("/health")
        assert res.status_code == 200
        req_id = res.headers.get(REQUEST_ID_HEADER)
        assert req_id is not None
        assert UUID_HEX_RE.fullmatch(req_id)


@pytest.mark.parametrize(
    "invalid_id",
    [
        "",
        "   ",
        "has space",
        "bad/slash",
        "bad:colon",
        "bad;semi",
        'bad"quote',
        "bad<script>",
        "unicode-বাংলা",
        "trailing-newline\n",
        "a" * 65,
        "x" * 200,
    ],
)
def test_invalid_empty_or_overlong_request_ids_are_replaced_and_never_reflected(
    invalid_id: str,
):
    assert is_valid_request_id(invalid_id) is False
    generated = resolve_request_id(invalid_id)
    assert generated != invalid_id
    assert UUID_HEX_RE.fullmatch(generated)

    # HTTP clients reject raw newlines in headers; test HTTP header path for wire-legal invalid values
    if "\n" not in invalid_id and "\r" not in invalid_id and invalid_id.isascii():
        with TestClient(main_module.app) as client:
            res = client.get("/health", headers={REQUEST_ID_HEADER: invalid_id})
            assert res.status_code == 200
            returned = res.headers.get(REQUEST_ID_HEADER)
            assert returned is not None
            assert returned != invalid_id
            assert UUID_HEX_RE.fullmatch(returned)


# ---------------------------------------------------------------------------
# 2. Response header propagation across 2xx, 4xx, 401/403, 503, and 500
# ---------------------------------------------------------------------------


def test_response_header_present_on_validation_422_and_auth_401():
    with TestClient(main_module.app) as client:
        # 422 validation error (invalid JSON payload for conversation creation)
        res_422 = client.post(
            "/api/conversations",
            json={"preferred_language": "invalid-lang"},
            headers={REQUEST_ID_HEADER: "req-val-422"},
        )
        assert res_422.status_code == 422
        assert res_422.headers.get(REQUEST_ID_HEADER) == "req-val-422"

        # 401 authentication error on admin endpoint
        res_401 = client.get(
            "/api/admin/auth/me",
            headers={REQUEST_ID_HEADER: "req-auth-401"},
        )
        assert res_401.status_code == 401
        assert res_401.headers.get(REQUEST_ID_HEADER) == "req-auth-401"


def test_response_header_present_on_database_unavailable_503():
    def _broken_db():
        raise OperationalError("SELECT 1", {}, Exception("db down"))
        yield  # pragma: no cover

    main_module.app.dependency_overrides[get_db] = _broken_db
    try:
        with TestClient(main_module.app) as client:
            stream = io.StringIO()
            configure_logging(
                Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
                stream=stream,
            )
            res = client.post(
                "/api/conversations",
                json={},
                headers={REQUEST_ID_HEADER: "req-db-503"},
            )
            assert res.status_code == 503
            assert res.headers.get(REQUEST_ID_HEADER) == "req-db-503"
            assert res.json() == {
                "detail": "Service temporarily unavailable. Please try again shortly."
            }
    finally:
        main_module.app.dependency_overrides.pop(get_db, None)

    entries = [json.loads(line) for line in stream.getvalue().splitlines() if line.strip()]
    db_err_logs = [e for e in entries if e.get("event") == "database_unavailable"]
    http_logs = [e for e in entries if e.get("event") == "http_request"]
    assert len(db_err_logs) == 1
    assert db_err_logs[0]["request_id"] == "req-db-503"
    assert len(http_logs) == 1
    assert http_logs[0]["request_id"] == "req-db-503"
    assert http_logs[0]["status_code"] == 503


def test_response_header_present_on_unhandled_500_and_context_does_not_leak():
    isolated_app = _make_isolated_app()
    stream = io.StringIO()
    configure_logging(
        Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
        stream=stream,
    )

    with TestClient(isolated_app, raise_server_exceptions=False) as client:
        res_500 = client.get("/crash", headers={REQUEST_ID_HEADER: "req-crash-500"})
        assert res_500.status_code == 500
        assert res_500.headers.get(REQUEST_ID_HEADER) == "req-crash-500"
        assert get_request_id() is None

        # Subsequent request without header gets a fresh server UUID, never the crashed request's ID
        res_next = client.get("/ok")
        assert res_next.status_code == 200
        next_id = res_next.headers.get(REQUEST_ID_HEADER)
        assert next_id is not None
        assert next_id != "req-crash-500"
        assert UUID_HEX_RE.fullmatch(next_id)
        assert res_next.json()["state_request_id"] == next_id
        assert res_next.json()["ctx_request_id"] == next_id
        assert get_request_id() is None

    output = stream.getvalue()
    assert "sensitive unhandled boom detail" not in output
    entries = [json.loads(line) for line in output.splitlines() if line.strip()]

    crash_http_logs = [
        e for e in entries if e.get("event") == "http_request" and e.get("http_path") == "/crash"
    ]
    assert len(crash_http_logs) == 1
    assert crash_http_logs[0]["request_id"] == "req-crash-500"
    assert crash_http_logs[0]["status_code"] == 500
    assert crash_http_logs[0]["error_type"] == "RuntimeError"

    before_crash_logs = [e for e in entries if e.get("event") == "test_before_crash"]
    assert len(before_crash_logs) == 1
    assert before_crash_logs[0]["request_id"] == "req-crash-500"


# ---------------------------------------------------------------------------
# 3. Structured logging integration & single http_request completion event
# ---------------------------------------------------------------------------


def test_application_logs_include_request_id_and_single_http_request_event_without_query_string():
    isolated_app = _make_isolated_app()
    stream = io.StringIO()
    configure_logging(
        Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
        stream=stream,
    )

    with TestClient(isolated_app) as client:
        res = client.get(
            "/ok?secret_token=DO-NOT-LOG-QUERY",
            headers={
                REQUEST_ID_HEADER: "req-log-check-1",
                "Authorization": "Bearer super-secret-auth-token",
                "Cookie": "session=super-secret-cookie",
            },
        )
        assert res.status_code == 200
        assert res.headers.get(REQUEST_ID_HEADER) == "req-log-check-1"
        assert res.json() == {
            "state_request_id": "req-log-check-1",
            "ctx_request_id": "req-log-check-1",
        }

    entries = [json.loads(line) for line in stream.getvalue().splitlines() if line.strip()]
    app_entries = [e for e in entries if e["logger"].startswith("app.")]
    app_output = json.dumps(app_entries)
    assert "DO-NOT-LOG-QUERY" not in app_output
    assert "super-secret-auth-token" not in app_output
    assert "super-secret-cookie" not in app_output

    inside_logs = [e for e in app_entries if e.get("event") == "test_inside_ok"]
    http_logs = [e for e in app_entries if e.get("event") == "http_request"]

    assert len(inside_logs) == 1
    assert inside_logs[0]["request_id"] == "req-log-check-1"

    assert len(http_logs) == 1
    req_log = http_logs[0]
    assert req_log["request_id"] == "req-log-check-1"
    assert req_log["http_method"] == "GET"
    assert req_log["http_path"] == "/ok"
    assert req_log["status_code"] == 200
    assert isinstance(req_log["duration_ms"], (int, float))
    assert req_log["duration_ms"] >= 0


def test_logging_filter_preserves_explicit_request_id_and_omits_when_no_context():
    stream = io.StringIO()
    configure_logging(
        Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
        stream=stream,
    )
    test_logger = logging.getLogger("app.test_ctx_filter")

    # Outside request context -> request_id omitted
    test_logger.info("outside context")

    # Inside request context -> auto-populated unless explicitly overridden
    token = set_request_id("ctx-id-1")
    try:
        test_logger.info("from context")
        test_logger.info("explicit override", extra={"request_id": "explicit-id-2"})
    finally:
        reset_request_id(token)

    assert get_request_id() is None

    entries = [json.loads(line) for line in stream.getvalue().splitlines() if line.strip()]
    assert "request_id" not in entries[0]
    assert entries[1]["request_id"] == "ctx-id-1"
    assert entries[2]["request_id"] == "explicit-id-2"


# ---------------------------------------------------------------------------
# 4. Concurrent async request isolation & ContextVar cleanup
# ---------------------------------------------------------------------------


def test_concurrent_async_requests_receive_distinct_isolated_request_ids():
    isolated_app = _make_isolated_app()

    async def _run_concurrent():
        transport = httpx.ASGITransport(app=isolated_app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://testserver"
        ) as client:
            responses = await asyncio.gather(
                client.get("/slow/one"),
                client.get("/slow/two"),
                client.get("/slow/three", headers={REQUEST_ID_HEADER: "client-fixed-3"}),
                client.get("/slow/four"),
            )
            return responses

    responses = asyncio.run(_run_concurrent())
    ids = [r.headers.get(REQUEST_ID_HEADER) for r in responses]
    assert len(set(ids)) == 4
    assert ids[2] == "client-fixed-3"

    for res, req_id in zip(responses, ids):
        assert res.status_code == 200
        body = res.json()
        assert body["first_id"] == req_id
        assert body["second_id"] == req_id

    assert get_request_id() is None


# ---------------------------------------------------------------------------
# 5. CORS support for X-Request-ID
# ---------------------------------------------------------------------------


def test_cors_allows_and_exposes_x_request_id_on_approved_origin():
    assert REQUEST_ID_HEADER in main_module.CORS_ALLOWED_HEADERS
    assert REQUEST_ID_HEADER in main_module.CORS_EXPOSE_HEADERS

    with TestClient(main_module.app) as client:
        preflight = client.options(
            "/api/conversations",
            headers={
                "Origin": "http://localhost:3000",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "Content-Type, X-Request-ID",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == "http://localhost:3000"
        allow_headers = preflight.headers.get("access-control-allow-headers", "").lower()
        assert "x-request-id" in allow_headers
        assert "content-type" in allow_headers
        assert preflight.headers.get(REQUEST_ID_HEADER) is not None

        actual = client.get(
            "/health",
            headers={
                "Origin": "http://localhost:3000",
                REQUEST_ID_HEADER: "cors-req-123",
            },
        )
        assert actual.status_code == 200
        assert actual.headers.get(REQUEST_ID_HEADER) == "cors-req-123"
        expose_headers = actual.headers.get("access-control-expose-headers", "").lower()
        assert "x-request-id" in expose_headers
        assert "retry-after" in expose_headers

        # Disallowed origin remains rejected
        disallowed = client.options(
            "/api/conversations",
            headers={
                "Origin": "https://unapproved.example.com",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "X-Request-ID",
            },
        )
        assert disallowed.headers.get("access-control-allow-origin") is None

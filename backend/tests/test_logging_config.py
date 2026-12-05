"""Focused unit tests for Phase 3D-1 structured backend logging."""

from __future__ import annotations

from datetime import datetime, timezone
import io
import json
import logging
import math
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.config import Settings, settings as app_settings
from app.logging_config import (
    JsonLogFormatter,
    SAFE_EXTRA_FIELDS,
    TextLogFormatter,
    UVICORN_LOGGERS,
    configure_logging,
    sanitize_log_text,
)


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


# ---------------------------------------------------------------------------
# 1. Settings validation & defaults for LOG_LEVEL and LOG_FORMAT
# ---------------------------------------------------------------------------


def test_log_settings_defaults_by_environment(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("LOG_LEVEL", raising=False)
    monkeypatch.delenv("LOG_FORMAT", raising=False)

    dev_cfg = Settings(_env_file=None, app_env="development")
    assert dev_cfg.log_level == "INFO"
    assert dev_cfg.log_format == "text"

    prod_cfg = Settings(_env_file=None, app_env="production")
    assert prod_cfg.log_level == "INFO"
    assert prod_cfg.log_format == "json"


def test_log_settings_environment_overrides_and_invalid_env_values(monkeypatch):
    monkeypatch.delenv("APP_ENV", raising=False)
    monkeypatch.delenv("LOG_LEVEL", raising=False)
    monkeypatch.delenv("LOG_FORMAT", raising=False)

    monkeypatch.setenv("LOG_LEVEL", "debug")
    monkeypatch.setenv("LOG_FORMAT", "json")
    dev_override = Settings(_env_file=None, app_env="development")
    assert dev_override.log_level == "DEBUG"
    assert dev_override.log_format == "json"

    monkeypatch.setenv("LOG_LEVEL", "warning")
    monkeypatch.setenv("LOG_FORMAT", "text")
    prod_override = Settings(_env_file=None, app_env="production")
    assert prod_override.log_level == "WARNING"
    assert prod_override.log_format == "text"

    monkeypatch.setenv("LOG_LEVEL", "TRACE")
    monkeypatch.setenv("LOG_FORMAT", "json")
    with pytest.raises((ValidationError, ValueError), match="LOG_LEVEL"):
        Settings(_env_file=None)

    monkeypatch.setenv("LOG_LEVEL", "INFO")
    monkeypatch.setenv("LOG_FORMAT", "yaml")
    with pytest.raises((ValidationError, ValueError), match="LOG_FORMAT"):
        Settings(_env_file=None)


def test_log_format_explicit_overrides_work(monkeypatch):
    monkeypatch.delenv("LOG_LEVEL", raising=False)
    monkeypatch.delenv("LOG_FORMAT", raising=False)

    dev_json = Settings(_env_file=None, app_env="development", log_format="JSON")
    assert dev_json.log_format == "json"

    prod_text = Settings(_env_file=None, app_env="production", log_format=" text ")
    assert prod_text.log_format == "text"

    empty_override_falls_back = Settings(
        _env_file=None, app_env="production", log_format="  "
    )
    assert empty_override_falls_back.log_format == "json"


@pytest.mark.parametrize("valid_level", ["debug", "INFO", " Warning ", "error", "CRITICAL"])
def test_log_level_accepts_all_valid_levels(valid_level: str):
    cfg = Settings(_env_file=None, log_level=valid_level)
    assert cfg.log_level == valid_level.strip().upper()


@pytest.mark.parametrize("bad_level", ["", "   ", "TRACE", "VERBOSE", "WARN", "10", "invalid"])
def test_invalid_log_level_fails_validation(bad_level: str):
    with pytest.raises((ValidationError, ValueError), match="LOG_LEVEL"):
        Settings(_env_file=None, log_level=bad_level)


@pytest.mark.parametrize("bad_format", ["xml", "yaml", "plain", "structured", "jsonlines"])
def test_invalid_log_format_fails_validation(bad_format: str):
    with pytest.raises((ValidationError, ValueError), match="LOG_FORMAT"):
        Settings(_env_file=None, log_format=bad_format)


def test_configure_logging_rejects_mutated_invalid_values():
    bad_level_cfg = SimpleNamespace(app_env="development", log_level="NOPE", log_format="text")
    with pytest.raises(ValueError, match="LOG_LEVEL"):
        configure_logging(bad_level_cfg)  # type: ignore[arg-type]

    bad_format_cfg = SimpleNamespace(app_env="development", log_level="INFO", log_format="xml")
    with pytest.raises(ValueError, match="LOG_FORMAT"):
        configure_logging(bad_format_cfg)  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# 2. JSON formatter structure, UTC ISO-8601 timestamp, optional & extra fields
# ---------------------------------------------------------------------------


def test_json_formatter_emits_single_line_valid_json_with_required_fields():
    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name="app.main",
        level=logging.INFO,
        pathname=__file__,
        lineno=42,
        msg="Line one\nLine two",
        args=(),
        exc_info=None,
    )

    rendered = formatter.format(record)
    assert "\n" not in rendered
    assert "\r" not in rendered

    parsed = json.loads(rendered)
    assert set(parsed.keys()) == {"timestamp", "level", "logger", "message"}
    assert parsed["level"] == "INFO"
    assert parsed["logger"] == "app.main"
    assert parsed["message"] == "Line one Line two"

    parsed_ts = datetime.fromisoformat(parsed["timestamp"])
    assert parsed_ts.tzinfo is not None
    assert parsed_ts.utcoffset() == timezone.utc.utcoffset(parsed_ts)


def test_json_formatter_handles_optional_fields_and_exc_info():
    formatter = JsonLogFormatter()
    try:
        raise RuntimeError("sensitive internal detail that must not be serialized")
    except RuntimeError as exc:
        exc_info = (type(exc), exc, exc.__traceback__)

    record = logging.LogRecord(
        name="app.prompts_manager",
        level=logging.ERROR,
        pathname=__file__,
        lineno=99,
        msg="Prompt lookup failed",
        args=(),
        exc_info=exc_info,
    )
    record.event = "prompt_fallback_db_error"
    record.request_id = "req-placeholder-001"

    parsed = json.loads(formatter.format(record))
    assert parsed["event"] == "prompt_fallback_db_error"
    assert parsed["request_id"] == "req-placeholder-001"
    assert parsed["error_type"] == "RuntimeError"
    assert "sensitive internal detail" not in json.dumps(parsed)


def test_json_formatter_handles_malformed_exc_info_and_logger_exception():
    formatter = JsonLogFormatter()
    for weird_exc_info in (True, (), (None, None, None), ("not-a-type",)):
        record = logging.LogRecord(
            name="app.test_exc",
            level=logging.ERROR,
            pathname=__file__,
            lineno=100,
            msg="Synthetic malformed exc_info",
            args=(),
            exc_info=None,
        )
        record.exc_info = weird_exc_info  # type: ignore[assignment]
        parsed = json.loads(formatter.format(record))
        assert parsed["message"] == "Synthetic malformed exc_info"
        assert "error_type" not in parsed

    bare_exc_record = logging.LogRecord(
        name="app.test_exc",
        level=logging.ERROR,
        pathname=__file__,
        lineno=101,
        msg="Synthetic bare exception",
        args=(),
        exc_info=None,
    )
    bare_exc_record.exc_info = ValueError("secret-bare-exc-detail")  # type: ignore[assignment]
    bare_parsed = json.loads(formatter.format(bare_exc_record))
    assert bare_parsed["error_type"] == "ValueError"
    assert "secret-bare-exc-detail" not in json.dumps(bare_parsed)

    # End-to-end logger.exception() in both JSON and text modes must not emit raw tracebacks
    for fmt in ("json", "text"):
        stream = io.StringIO()
        configure_logging(
            Settings(_env_file=None, app_env="production", log_level="INFO", log_format=fmt),
            stream=stream,
        )
        try:
            raise KeyError("secret-traceback-value-9876")
        except KeyError:
            logging.getLogger("app.test_exc").exception(
                "Operation failed", extra={"event": "op_failed"}
            )
        output = stream.getvalue().strip()
        assert "\n" not in output
        assert "Traceback" not in output
        assert "secret-traceback-value-9876" not in output
        if fmt == "json":
            parsed = json.loads(output)
            assert parsed["error_type"] == "KeyError"
            assert parsed["event"] == "op_failed"
        else:
            assert "error_type=KeyError" in output
            assert "event=op_failed" in output


def test_reason_not_in_safe_extra_fields():
    assert "reason" not in SAFE_EXTRA_FIELDS
    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name="app.main",
        level=logging.INFO,
        pathname=__file__,
        lineno=110,
        msg="Check generic reason dropped",
        args=(),
        exc_info=None,
    )
    record.reason = "uncontrolled-free-form-reason"
    parsed = json.loads(formatter.format(record))
    assert "reason" not in parsed


def test_json_formatter_includes_safe_extras_and_drops_arbitrary_or_sensitive_fields():
    class CustomOpaqueObject:
        def __repr__(self) -> str:
            return "SECRET_CUSTOM_OBJECT_REPR"

    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name="app.main",
        level=logging.WARNING,
        pathname=__file__,
        lineno=120,
        msg="Operational warning",
        args=(),
        exc_info=None,
    )
    # Safe allowlisted scalars
    record.event = "llm_provider_error"
    record.component = "llm"
    record.http_method = "POST"
    record.http_path = "/api/conversations/c1/messages"
    record.status_code = 503
    record.duration_ms = 124.5
    record.conversation_id = "conv-123"
    record.provider = "google"

    # Arbitrary / non-scalar objects even under allowlisted keys
    record.stage = CustomOpaqueObject()
    record.prompt_status = ["list-not-allowed"]
    record.attachment_id = b"raw-image-bytes"
    record.environment = math.nan
    record.prompt_version_id = {"nested": "dict-not-allowed"}

    # Sensitive / non-allowlisted keys
    record.request_body = '{"content": "visitor private message"}'
    record.headers = {"Authorization": "Bearer super-secret-token"}
    record.cookies = "visitor_session=secret-cookie-value"
    record.database_url = "postgresql+psycopg://admin:TopSecretPW@db.prod:5432/sales"
    record.api_key = "AIzaSy-secret-key"
    record.password = "SuperSecretPassword123!"
    record.prompt_content = "full prompt text"

    rendered = formatter.format(record)
    parsed = json.loads(rendered)

    assert parsed["event"] == "llm_provider_error"
    assert parsed["component"] == "llm"
    assert parsed["http_method"] == "POST"
    assert parsed["http_path"] == "/api/conversations/c1/messages"
    assert parsed["status_code"] == 503
    assert parsed["duration_ms"] == 124.5
    assert parsed["conversation_id"] == "conv-123"
    assert parsed["provider"] == "google"

    # Arbitrary objects under allowlisted keys must be dropped
    assert "stage" not in parsed
    assert "prompt_status" not in parsed
    assert "attachment_id" not in parsed
    assert "environment" not in parsed
    assert "prompt_version_id" not in parsed

    # Sensitive / non-allowlisted keys and values must never appear
    for forbidden_key in (
        "request_body",
        "headers",
        "cookies",
        "database_url",
        "api_key",
        "password",
        "prompt_content",
    ):
        assert forbidden_key not in parsed

    for secret_fragment in (
        "SECRET_CUSTOM_OBJECT_REPR",
        "visitor private message",
        "super-secret-token",
        "secret-cookie-value",
        "TopSecretPW",
        "AIzaSy-secret-key",
        "SuperSecretPassword123!",
        "full prompt text",
        "raw-image-bytes",
    ):
        assert secret_fragment not in rendered


def test_sanitize_log_text_redacts_inline_credentials_and_bearer_tokens():
    raw = (
        "Connection failed for postgresql+psycopg://prod_user:MySecretPass@db.host:5432/app "
        "and https://secret-token@example.com/api "
        "with Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret\nNext line"
    )
    sanitized = sanitize_log_text(raw)
    assert "MySecretPass" not in sanitized
    assert "secret-token" not in sanitized
    assert "eyJhbGciOiJIUzI1NiJ9" not in sanitized
    assert "\n" not in sanitized
    assert "postgresql+psycopg://[REDACTED]@db.host:5432/app" in sanitized
    assert "https://[REDACTED]@example.com/api" in sanitized
    assert "Bearer [REDACTED]" in sanitized

    # Ordinary URL paths containing '@' and plain email addresses are preserved.
    safe_text = "Path https://example.com/users/alice@example.com for support@example.com"
    assert sanitize_log_text(safe_text) == safe_text


def test_sanitize_log_text_normalizes_unicode_line_separators_and_preserves_unicode():
    formatter = JsonLogFormatter()
    record = logging.LogRecord(
        name="app.main",
        level=logging.INFO,
        pathname=__file__,
        lineno=150,
        msg="Hello\u2028café\u2029স্বাগতম",
        args=(),
        exc_info=None,
    )
    rendered = formatter.format(record)
    assert "\u2028" not in rendered
    assert "\u2029" not in rendered
    assert "\n" not in rendered
    parsed = json.loads(rendered)
    assert parsed["message"] == "Hello café স্বাগতম"


# ---------------------------------------------------------------------------
# 3. Text formatter
# ---------------------------------------------------------------------------


def test_text_formatter_produces_readable_output():
    formatter = TextLogFormatter()
    record = logging.LogRecord(
        name="app.main",
        level=logging.INFO,
        pathname=__file__,
        lineno=10,
        msg="Application startup validated",
        args=(),
        exc_info=None,
    )
    record.event = "app_startup"
    record.environment = "development"

    rendered = formatter.format(record)
    assert "\n" not in rendered
    assert "INFO" in rendered
    assert "[app.main]" in rendered
    assert "Application startup validated" in rendered
    assert "event=app_startup" in rendered
    assert "environment=development" in rendered
    # Leading token is a valid UTC ISO-8601 timestamp
    ts_token = rendered.split(" ", 1)[0]
    parsed_ts = datetime.fromisoformat(ts_token)
    assert parsed_ts.utcoffset() == timezone.utc.utcoffset(parsed_ts)


# ---------------------------------------------------------------------------
# 4. configure_logging: level filtering, Uvicorn integration, idempotency
# ---------------------------------------------------------------------------


def test_log_level_filtering_works():
    stream = io.StringIO()
    cfg = Settings(app_env="production", log_level="WARNING", log_format="json")
    configure_logging(cfg, stream=stream)

    app_logger = logging.getLogger("app.test_filter")
    app_logger.debug("debug message")
    app_logger.info("info message")
    app_logger.warning("warning message", extra={"event": "warn_test"})
    app_logger.error("error message", extra={"event": "err_test"})

    lines = [line for line in stream.getvalue().splitlines() if line.strip()]
    assert len(lines) == 2
    entries = [json.loads(line) for line in lines]
    assert [e["level"] for e in entries] == ["WARNING", "ERROR"]
    assert [e["message"] for e in entries] == ["warning message", "error message"]


def test_application_and_uvicorn_loggers_emit_once_with_same_formatter():
    # Simulate pre-existing Uvicorn default handlers before configure_logging runs.
    for uv_name in UVICORN_LOGGERS:
        uv_logger = logging.getLogger(uv_name)
        uv_logger.addHandler(logging.StreamHandler(io.StringIO()))
        uv_logger.propagate = False

    stream = io.StringIO()
    cfg = Settings(app_env="production", log_level="INFO", log_format="json")
    configure_logging(cfg, stream=stream)

    logging.getLogger("app.main").info("app event", extra={"event": "app_event"})
    logging.getLogger("uvicorn").info("uvicorn started")
    logging.getLogger("uvicorn.error").error("uvicorn error")
    logging.getLogger("uvicorn.access").info(
        '%s - "%s %s HTTP/%s" %d',
        "127.0.0.1:50000",
        "GET",
        "/health",
        "1.1",
        200,
    )

    lines = [line for line in stream.getvalue().splitlines() if line.strip()]
    assert len(lines) == 4
    entries = [json.loads(line) for line in lines]
    assert [e["logger"] for e in entries] == [
        "app.main",
        "uvicorn",
        "uvicorn.error",
        "uvicorn.access",
    ]
    assert entries[3]["message"] == '127.0.0.1:50000 - "GET /health HTTP/1.1" 200'
    for uv_name in UVICORN_LOGGERS:
        uv_logger = logging.getLogger(uv_name)
        assert uv_logger.handlers == []
        assert uv_logger.propagate is True


def test_configure_logging_preserves_unrelated_and_caplog_handlers(tmp_path, caplog):
    class CustomStreamHandler(logging.StreamHandler):
        pass

    root = logging.getLogger()
    custom_stream_handler = CustomStreamHandler(io.StringIO())
    file_handler = logging.FileHandler(tmp_path / "unrelated.log")
    null_handler = logging.NullHandler()
    root.addHandler(custom_stream_handler)
    root.addHandler(file_handler)
    root.addHandler(null_handler)

    try:
        stream = io.StringIO()
        cfg = Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json")
        configure_logging(cfg, stream=stream)
        configure_logging(cfg, stream=stream)

        assert custom_stream_handler in root.handlers
        assert file_handler in root.handlers
        assert null_handler in root.handlers
        assert caplog.handler in root.handlers

        managed_handlers = [
            h for h in root.handlers if getattr(h, "_ai_sales_managed_log_handler", False)
        ]
        assert len(managed_handlers) == 1

        with caplog.at_level(logging.INFO, logger="app.handler_check"):
            logging.getLogger("app.handler_check").info("preserved handler check")

        assert any("preserved handler check" in rec.message for rec in caplog.records)
        lines = [line for line in stream.getvalue().splitlines() if line.strip()]
        assert len(lines) == 1
    finally:
        root.removeHandler(custom_stream_handler)
        root.removeHandler(file_handler)
        root.removeHandler(null_handler)
        file_handler.close()


def test_lifespan_reapplies_logging_after_programmatic_uvicorn_dictconfig():
    from fastapi.testclient import TestClient

    from app import main as main_module

    # Simulate programmatic uvicorn.run(app) applying its default handlers
    # *after* app.main has already been imported.
    for uv_name in UVICORN_LOGGERS:
        uv_logger = logging.getLogger(uv_name)
        uv_logger.handlers.clear()
        uv_logger.addHandler(logging.StreamHandler(io.StringIO()))
        uv_logger.propagate = False

    with TestClient(main_module.app) as client:
        res = client.get("/health")
        assert res.status_code == 200

        root = logging.getLogger()
        managed_handlers = [
            h for h in root.handlers if getattr(h, "_ai_sales_managed_log_handler", False)
        ]
        assert len(managed_handlers) == 1
        for uv_name in UVICORN_LOGGERS:
            uv_logger = logging.getLogger(uv_name)
            assert uv_logger.handlers == []
            assert uv_logger.propagate is True


def test_repeated_configure_logging_does_not_duplicate_handlers():
    stream = io.StringIO()
    cfg = Settings(app_env="development", log_level="INFO", log_format="text")

    configure_logging(cfg, stream=stream)
    configure_logging(cfg, stream=stream)
    configure_logging(cfg, stream=stream)

    root = logging.getLogger()
    managed_handlers = [
        h for h in root.handlers if getattr(h, "_ai_sales_managed_log_handler", False)
    ]
    assert len(managed_handlers) == 1

    logging.getLogger("app.repeat_check").info("single entry expected")
    lines = [line for line in stream.getvalue().splitlines() if line.strip()]
    assert len(lines) == 1


# ---------------------------------------------------------------------------
# 5. Main application error logging does not leak raw sensitive exception text
# ---------------------------------------------------------------------------


def test_main_error_paths_do_not_expose_raw_exception_details(monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from sqlalchemy.pool import StaticPool

    from app import main as main_module
    from app.database import Base, get_db
    from app.llm_adapter import ModelConfigurationError
    from app.storage import StorageError

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    def _override_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    stream = io.StringIO()
    monkeypatch.setattr(app_settings, "rate_limit_enabled", False)
    main_module.app.dependency_overrides[get_db] = _override_db
    try:
        with TestClient(main_module.app) as client:
            configure_logging(
                Settings(
                    _env_file=None,
                    app_env="production",
                    log_level="INFO",
                    log_format="json",
                ),
                stream=stream,
            )
            conv_id = client.post("/api/conversations", json={}).json()["id"]

            # 1) StorageError with sensitive internal filesystem/secret path
            def _boom_storage(**_kwargs):
                raise StorageError("/private/secret/disk/path/api_key=leak-storage-999")

            monkeypatch.setattr(main_module, "save_image", _boom_storage)
            png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
            res_upload = client.post(
                f"/api/conversations/{conv_id}/attachments",
                files={"file": ("sample.png", png_bytes, "image/png")},
            )
            assert res_upload.status_code == 500

            # 2) ModelConfigurationError with sensitive key text
            def _boom_config(*_args, **_kwargs):
                raise ModelConfigurationError("LLM_API_KEY=AIzaSy-DO-NOT-LOG-THIS")

            from app.sales_intelligence import ExtractedProfileUpdate

            monkeypatch.setattr(main_module, "generate_reply", _boom_config)
            monkeypatch.setattr(
                main_module,
                "extract_profile_facts",
                lambda *_a, **_k: ExtractedProfileUpdate(),
            )
            monkeypatch.setattr(main_module, "verify_ai_available", lambda *_a, **_k: None)
            res_msg = client.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "log-safe-1", "content": "Hello private visitor text"},
            )
            assert res_msg.status_code == 503
    finally:
        main_module.app.dependency_overrides.pop(get_db, None)
        Base.metadata.drop_all(bind=engine)
        engine.dispose()

    output = stream.getvalue()
    entries = [json.loads(line) for line in output.splitlines() if line.strip()]
    events = {e.get("event"): e for e in entries if e.get("event")}

    assert "attachment_storage_failed" in events
    assert events["attachment_storage_failed"]["error_type"] == "StorageError"
    assert "llm_configuration_error" in events
    assert events["llm_configuration_error"]["error_type"] == "ModelConfigurationError"

    assert "leak-storage-999" not in output
    assert "AIzaSy-DO-NOT-LOG-THIS" not in output
    assert "Hello private visitor text" not in output

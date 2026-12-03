"""Centralized structured logging configuration for the backend API (Phase 3D-1).

Uses Python's standard-library ``logging`` module only. Emits either single-line
UTC ISO-8601 JSON logs (production default) or readable text logs (development
default) to standard output, and normalizes Uvicorn loggers to avoid duplicate
entries.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import math
import re
import sys
from typing import Any, TextIO

from app.config import (
    Settings,
    VALID_LOG_FORMATS,
    VALID_LOG_LEVELS,
    settings as default_settings,
)
from app.request_context import get_request_id

UVICORN_LOGGERS: tuple[str, ...] = ("uvicorn", "uvicorn.error", "uvicorn.access")

# Allowlist of safe structured fields accepted from ``LogRecord`` ``extra``.
# Arbitrary objects, request bodies, headers, cookies, credentials, prompts,
# conversation text, uploaded bytes, and personal data must never be listed here.
SAFE_EXTRA_FIELDS: frozenset[str] = frozenset(
    {
        "event",
        "request_id",
        "error_type",
        "component",
        "http_method",
        "http_path",
        "status_code",
        "duration_ms",
        "conversation_id",
        "attachment_id",
        "prompt_version_id",
        "prompt_status",
        "provider",
        "environment",
        "stage",
    }
)

MAX_LOG_STRING_LENGTH = 2000

_MANAGED_HANDLER_ATTR = "_ai_sales_managed_log_handler"
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_LINE_BREAKS_RE = re.compile(r"[\r\n\u2028\u2029]+")
_URL_CREDENTIALS_RE = re.compile(r"([a-zA-Z][a-zA-Z0-9+.-]*://)([^/\s@]+)@")
_BEARER_TOKEN_RE = re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*")


def sanitize_log_text(value: str, *, max_length: int = MAX_LOG_STRING_LENGTH) -> str:
    """Sanitize log text for single-line output and redact common inline secrets."""
    cleaned = _LINE_BREAKS_RE.sub(" ", value)
    cleaned = _CONTROL_CHARS_RE.sub("", cleaned)
    cleaned = _URL_CREDENTIALS_RE.sub(r"\1[REDACTED]@", cleaned)
    cleaned = _BEARER_TOKEN_RE.sub("Bearer [REDACTED]", cleaned)
    if len(cleaned) > max_length:
        cleaned = cleaned[: max_length - 3] + "..."
    return cleaned


def _coerce_safe_scalar(value: Any) -> str | int | float | bool | None:
    """Allow only JSON-safe primitive scalars; reject arbitrary objects."""
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return value
    if isinstance(value, str):
        sanitized = sanitize_log_text(value)
        return sanitized if sanitized else None
    # Do not serialize dicts, lists, bytes, exceptions, requests, or custom objects.
    return None


def _extract_safe_extras(record: logging.LogRecord) -> dict[str, str | int | float | bool]:
    extras: dict[str, str | int | float | bool] = {}
    for key in sorted(SAFE_EXTRA_FIELDS):
        if key not in record.__dict__:
            continue
        coerced = _coerce_safe_scalar(record.__dict__[key])
        if coerced is not None:
            extras[key] = coerced

    if "request_id" not in extras:
        ctx_request_id = get_request_id()
        if ctx_request_id is not None:
            coerced_ctx_id = _coerce_safe_scalar(ctx_request_id)
            if coerced_ctx_id is not None:
                extras["request_id"] = coerced_ctx_id

    if "error_type" not in extras and record.exc_info:
        exc_type: object | None = None
        if isinstance(record.exc_info, tuple) and len(record.exc_info) >= 1:
            exc_type = record.exc_info[0]
        elif isinstance(record.exc_info, BaseException):
            exc_type = type(record.exc_info)
        exc_type_name = (
            getattr(exc_type, "__name__", None) if isinstance(exc_type, type) else None
        )
        if isinstance(exc_type_name, str) and exc_type_name:
            extras["error_type"] = sanitize_log_text(exc_type_name)

    return extras


def _utc_iso_timestamp(created: float) -> str:
    return datetime.fromtimestamp(created, tz=timezone.utc).isoformat()


class JsonLogFormatter(logging.Formatter):
    """Single-line UTC ISO-8601 JSON log formatter with strict extra allowlisting."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": _utc_iso_timestamp(record.created),
            "level": record.levelname,
            "logger": sanitize_log_text(record.name),
            "message": sanitize_log_text(record.getMessage()),
        }

        extras = _extract_safe_extras(record)
        for core_optional in ("event", "request_id", "error_type"):
            if core_optional in extras:
                payload[core_optional] = extras.pop(core_optional)

        for key, value in extras.items():
            payload[key] = value

        return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


class TextLogFormatter(logging.Formatter):
    """Readable single-line UTC text formatter for local development."""

    def format(self, record: logging.LogRecord) -> str:
        timestamp = _utc_iso_timestamp(record.created)
        level = record.levelname
        logger_name = sanitize_log_text(record.name)
        message = sanitize_log_text(record.getMessage())

        extras = _extract_safe_extras(record)
        if extras:
            ordered_keys = [
                k for k in ("event", "request_id", "error_type") if k in extras
            ] + [
                k for k in sorted(extras) if k not in ("event", "request_id", "error_type")
            ]
            suffix = " " + " ".join(f"{key}={extras[key]}" for key in ordered_keys)
        else:
            suffix = ""

        return f"{timestamp} {level} [{logger_name}] {message}{suffix}"


def resolve_log_level(cfg: Settings) -> tuple[str, int]:
    """Validate and resolve the configured log level to (name, numeric_level)."""
    raw = getattr(cfg, "log_level", None)
    if not isinstance(raw, str):
        raise ValueError(
            "LOG_LEVEL must be one of: DEBUG, INFO, WARNING, ERROR, CRITICAL."
        )
    normalized = raw.strip().upper()
    if normalized not in VALID_LOG_LEVELS:
        raise ValueError(
            "LOG_LEVEL must be one of: DEBUG, INFO, WARNING, ERROR, CRITICAL."
        )
    return normalized, getattr(logging, normalized)


def resolve_log_format(cfg: Settings) -> str:
    """Validate and resolve the configured log format ('json' or 'text')."""
    raw = getattr(cfg, "log_format", None)
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        is_prod = (getattr(cfg, "app_env", "") or "").strip().lower() == "production"
        return "json" if is_prod else "text"
    if not isinstance(raw, str):
        raise ValueError("LOG_FORMAT must be one of: json, text.")
    normalized = raw.strip().lower()
    if normalized not in VALID_LOG_FORMATS:
        raise ValueError("LOG_FORMAT must be one of: json, text.")
    return normalized


def build_formatter(log_format: str) -> logging.Formatter:
    """Instantiate the configured standard-library log formatter."""
    normalized = log_format.strip().lower()
    if normalized == "json":
        return JsonLogFormatter()
    if normalized == "text":
        return TextLogFormatter()
    raise ValueError("LOG_FORMAT must be one of: json, text.")


class RequestContextFilter(logging.Filter):
    """Populate ``record.request_id`` from the active ContextVar when not explicitly set."""

    def filter(self, record: logging.LogRecord) -> bool:
        existing = record.__dict__.get("request_id")
        if isinstance(existing, str) and existing.strip():
            return True
        current = get_request_id()
        if current is not None:
            record.request_id = current
        return True


def configure_logging(
    cfg: Settings | None = None,
    *,
    stream: TextIO | None = None,
) -> logging.Handler:
    """Configure root, application, and Uvicorn logging idempotently to stdout.

    Safe to call multiple times: replaces only handlers explicitly registered
    by this module so unrelated handlers (including FileHandler, custom
    StreamHandler subclasses, and pytest caplog handlers) are preserved.
    """
    active = default_settings if cfg is None else cfg
    _, numeric_level = resolve_log_level(active)
    log_format = resolve_log_format(active)
    formatter = build_formatter(log_format)

    handler = logging.StreamHandler(stream=sys.stdout if stream is None else stream)
    handler.setLevel(numeric_level)
    handler.setFormatter(formatter)
    handler.addFilter(RequestContextFilter())
    setattr(handler, _MANAGED_HANDLER_ATTR, True)

    root_logger = logging.getLogger()
    root_logger.setLevel(numeric_level)
    for existing in list(root_logger.handlers):
        if getattr(existing, _MANAGED_HANDLER_ATTR, False):
            root_logger.removeHandler(existing)
    root_logger.addHandler(handler)

    # Ensure Uvicorn loggers emit through the single root handler without
    # duplicate entries or mixed formatters.
    for logger_name in UVICORN_LOGGERS:
        uv_logger = logging.getLogger(logger_name)
        uv_logger.handlers.clear()
        uv_logger.setLevel(numeric_level)
        uv_logger.propagate = True

    return handler

"""Per-request correlation ID context and validation helpers (Phase 3D-2).

Uses ``contextvars.ContextVar`` so concurrent async requests remain isolated
and cleanup is guaranteed via token-based reset in ``finally`` blocks.
"""

from __future__ import annotations

from contextvars import ContextVar, Token
import re
import uuid

REQUEST_ID_HEADER = "X-Request-ID"
REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

_request_id_ctx: ContextVar[str | None] = ContextVar("request_id", default=None)


def is_valid_request_id(value: str | None) -> bool:
    """Return True only when value strictly matches ``^[A-Za-z0-9._-]{1,64}$``."""
    if not isinstance(value, str):
        return False
    return bool(REQUEST_ID_PATTERN.fullmatch(value))


def generate_request_id() -> str:
    """Generate a new server-side request ID."""
    return uuid.uuid4().hex


def resolve_request_id(raw_value: str | None) -> str:
    """Accept a valid client-supplied request ID or generate a new server UUID."""
    if raw_value is not None and is_valid_request_id(raw_value):
        return raw_value
    return generate_request_id()


def get_request_id() -> str | None:
    """Return the active request ID for the current execution context, if any."""
    return _request_id_ctx.get()


def set_request_id(request_id: str | None) -> Token[str | None]:
    """Bind a request ID to the current execution context and return its reset token."""
    return _request_id_ctx.set(request_id)


def reset_request_id(token: Token[str | None]) -> None:
    """Restore the previous request ID context using the token from ``set_request_id``."""
    _request_id_ctx.reset(token)

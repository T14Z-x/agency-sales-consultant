"""Pure ASGI middleware for secure request ID propagation and access logging (Phase 3D-2).

Wrapping the ASGI middleware stack outside Starlette's ``ServerErrorMiddleware``
guarantees that ``X-Request-ID`` is injected into every HTTP response, including
unhandled 500 responses, while emitting exactly one structured ``http_request``
completion log and resetting the ContextVar in a ``finally`` block.
"""

from __future__ import annotations

import logging
from time import perf_counter
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.request_context import (
    REQUEST_ID_HEADER,
    reset_request_id,
    resolve_request_id,
    set_request_id,
)

logger = logging.getLogger(__name__)

_REQUEST_ID_HEADER_BYTES = REQUEST_ID_HEADER.lower().encode("ascii")


def _extract_header_value(scope: Scope, header_name: bytes) -> str | None:
    for raw_key, raw_val in scope.get("headers") or ():
        if raw_key.lower() == header_name:
            try:
                return raw_val.decode("latin-1")
            except UnicodeDecodeError:
                return None
    return None


class RequestIDMiddleware:
    """Pure ASGI middleware for request ID validation, propagation, and logging."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        raw_request_id = _extract_header_value(scope, _REQUEST_ID_HEADER_BYTES)
        request_id = resolve_request_id(raw_request_id)

        state = scope.setdefault("state", {})
        if isinstance(state, dict):
            state["request_id"] = request_id

        token = set_request_id(request_id)
        started_at = perf_counter()
        status_code: int | None = None
        unhandled_error_type: str | None = None

        async def send_with_request_id(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                raw_headers = list(message.get("headers") or [])
                filtered_headers = [
                    (k, v)
                    for k, v in raw_headers
                    if k.lower() != _REQUEST_ID_HEADER_BYTES
                ]
                filtered_headers.append(
                    (_REQUEST_ID_HEADER_BYTES, request_id.encode("ascii"))
                )
                message = {**message, "headers": filtered_headers}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        except Exception as exc:
            unhandled_error_type = type(exc).__name__
            if status_code is None:
                status_code = 500
            raise
        finally:
            try:
                duration_ms = round((perf_counter() - started_at) * 1000.0, 2)
                method = str(scope.get("method") or "")
                # ASGI scope["path"] excludes query strings by specification.
                path = str(scope.get("path") or "")
                final_status = 500 if status_code is None else status_code
                extra: dict[str, Any] = {
                    "event": "http_request",
                    "request_id": request_id,
                    "http_method": method,
                    "http_path": path,
                    "status_code": final_status,
                    "duration_ms": duration_ms,
                }
                if unhandled_error_type is not None:
                    extra["error_type"] = unhandled_error_type
                logger.info(
                    "HTTP %s %s -> %s (%.2fms)",
                    method,
                    path,
                    final_status,
                    duration_ms,
                    extra=extra,
                )
            finally:
                reset_request_id(token)

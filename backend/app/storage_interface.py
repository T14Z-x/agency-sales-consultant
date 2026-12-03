"""Provider-independent contract for binary attachment storage (Phase 3D-3).

Application and retention layers depend on ``AttachmentStorage`` rather than on
local filesystem operations or provider-specific SDKs. Authorization, ownership,
and content validation remain in the application layer.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable


class StorageError(RuntimeError):
    """Base error raised when attachment storage cannot complete an operation."""


@runtime_checkable
class AttachmentStorage(Protocol):
    """Minimal provider-independent contract for storing attachment bytes."""

    def save(self, storage_key: str, data: bytes) -> str:
        """Persist ``data`` under ``storage_key`` without overwriting existing objects.

        Returns the SHA-256 hex digest of the stored bytes.
        Raises ``StorageError`` on invalid keys, existing keys, or write failures.
        """
        ...

    def read(self, storage_key: str) -> bytes:
        """Return the raw bytes stored at ``storage_key``.

        Raises ``FileNotFoundError`` when no object exists at ``storage_key``.
        Raises ``StorageError`` on invalid keys or backend read failures.
        """
        ...

    def delete(self, storage_key: str) -> None:
        """Delete the object at ``storage_key`` idempotently.

        Deleting a missing key succeeds without error so retryable deletion jobs
        remain idempotent. Raises ``StorageError`` on invalid keys or delete failures.
        """
        ...

    def exists(self, storage_key: str) -> bool:
        """Return ``True`` if an object exists at ``storage_key``, else ``False``.

        Raises ``StorageError`` on invalid keys.
        """
        ...

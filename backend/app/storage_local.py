"""Local filesystem adapter implementing ``AttachmentStorage`` (Phase 3D-3).

Isolates all filesystem operations, path validation, symlink guards, and atomic
writes behind the provider-independent ``AttachmentStorage`` protocol without
exposing local absolute paths to callers.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import tempfile

from app.storage_interface import StorageError

_MAX_STORAGE_KEY_LENGTH = 255
_KEY_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


def _resolve_root_dir(root_dir: str | Path) -> Path:
    root = Path(root_dir)
    if not root.is_absolute():
        root = Path(__file__).resolve().parents[2] / root
    return root.resolve()


def _validate_storage_key_segments(storage_key: str) -> tuple[str, ...]:
    """Validate a relative, provider-independent storage key and return its segments."""
    if not isinstance(storage_key, str) or not storage_key:
        raise StorageError("Invalid attachment storage key.")
    if len(storage_key) > _MAX_STORAGE_KEY_LENGTH:
        raise StorageError("Invalid attachment storage key.")
    if _CONTROL_CHARS_RE.search(storage_key):
        raise StorageError("Invalid attachment storage key.")
    if "\\" in storage_key or ":" in storage_key:
        raise StorageError("Invalid attachment storage key.")
    if storage_key.startswith("/") or storage_key.endswith("/"):
        raise StorageError("Invalid attachment storage key.")

    segments = storage_key.split("/")
    if any(not seg for seg in segments):
        raise StorageError("Invalid attachment storage key.")

    for segment in segments:
        if segment in (".", "..") or not _KEY_SEGMENT_RE.fullmatch(segment):
            raise StorageError("Invalid attachment storage key.")

    return tuple(segments)


class LocalFileStorage:
    """Local filesystem implementation of ``AttachmentStorage``."""

    def __init__(self, root_dir: str | Path) -> None:
        self._root_dir = _resolve_root_dir(root_dir)

    def _resolve_safe_path(self, storage_key: str) -> Path:
        segments = _validate_storage_key_segments(storage_key)
        root = self._root_dir

        current = root
        for segment in segments:
            current = current / segment
            if current.is_symlink():
                raise StorageError("Symlinks are not permitted in attachment storage.")

        resolved = current.resolve()
        try:
            resolved.relative_to(root)
        except ValueError as error:
            raise StorageError("Invalid attachment storage key.") from error
        if resolved == root:
            raise StorageError("Invalid attachment storage key.")
        return current

    def save(self, storage_key: str, data: bytes) -> str:
        target_path = self._resolve_safe_path(storage_key)

        if target_path.exists() or target_path.is_symlink():
            raise StorageError("Attachment storage key already exists.")

        try:
            target_path.parent.mkdir(parents=True, exist_ok=True)
        except OSError as error:
            raise StorageError("Could not prepare attachment storage directory.") from error

        # Re-verify parent directories are not symlinks after mkdir.
        self._resolve_safe_path(storage_key)

        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="wb",
                dir=target_path.parent,
                prefix=".tmp-",
                delete=False,
            ) as tmp_file:
                tmp_path = Path(tmp_file.name)
                tmp_file.write(data)
                tmp_file.flush()
                os.fsync(tmp_file.fileno())

            os.chmod(tmp_path, 0o640)
            # Atomic exclusive link prevents overwriting an existing key under concurrency.
            os.link(tmp_path, target_path)
            os.unlink(tmp_path)
            tmp_path = None
        except FileExistsError as error:
            raise StorageError("Attachment storage key already exists.") from error
        except OSError as error:
            raise StorageError("Failed to write attachment to storage.") from error
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass

        return hashlib.sha256(data).hexdigest()

    def read(self, storage_key: str) -> bytes:
        target_path = self._resolve_safe_path(storage_key)
        if not target_path.exists():
            raise FileNotFoundError("Stored attachment file is missing.")
        if target_path.is_symlink() or not target_path.is_file():
            raise StorageError("Invalid attachment storage target.")
        try:
            return target_path.read_bytes()
        except FileNotFoundError:
            raise
        except OSError as error:
            raise StorageError("Failed to read attachment from storage.") from error

    def delete(self, storage_key: str) -> None:
        target_path = self._resolve_safe_path(storage_key)
        if target_path.is_symlink():
            raise StorageError("Symlinks are not permitted in attachment storage.")
        if not target_path.exists():
            return
        if not target_path.is_file():
            raise StorageError("Invalid attachment storage target.")
        try:
            target_path.unlink(missing_ok=True)
        except OSError as error:
            raise StorageError("Failed to delete attachment from storage.") from error

    def exists(self, storage_key: str) -> bool:
        target_path = self._resolve_safe_path(storage_key)
        return target_path.is_file() and not target_path.is_symlink()

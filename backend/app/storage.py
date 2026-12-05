"""Attachment storage facade, content validation helpers, and provider selection (Phase 3D-3).

Application modules depend on ``AttachmentStorage`` (or the thin helper functions
in this module that delegate to ``get_storage_backend()``) rather than directly
touching the local filesystem.
"""

from __future__ import annotations

from pathlib import Path
import re

from app.config import Settings, VALID_STORAGE_BACKENDS, settings
from app.storage_interface import AttachmentStorage, StorageError
from app.storage_local import LocalFileStorage

ALLOWED_IMAGE_EXTENSIONS: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


def detect_image_mime_type(data: bytes) -> str | None:
    """Detect PNG, JPEG, or WebP strictly from file magic bytes."""
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def sanitize_filename(filename: str | None) -> str:
    if not filename:
        return "image"
    base = Path(filename).name
    cleaned = _CONTROL_CHARS_RE.sub("", base).strip()
    if not cleaned:
        return "image"
    return cleaned[:255]


def build_attachment_storage_key(
    *,
    conversation_id: str,
    attachment_id: str,
    mime_type: str,
) -> str:
    """Build a safe, provider-independent relative storage key for an attachment."""
    if not _SAFE_SEGMENT_RE.fullmatch(conversation_id) or not _SAFE_SEGMENT_RE.fullmatch(
        attachment_id
    ):
        raise StorageError("Invalid conversation or attachment identifier.")
    extension = ALLOWED_IMAGE_EXTENSIONS.get(mime_type)
    if extension is None:
        raise StorageError(f"Unsupported image MIME type: {mime_type}")
    return f"{conversation_id}/{attachment_id}{extension}"


def get_storage_backend(cfg: Settings | None = None) -> AttachmentStorage:
    """Resolve and return the configured ``AttachmentStorage`` adapter.

    Avoids global mutable state so tests overriding ``settings.upload_dir`` or
    passing custom ``Settings`` instances stay completely isolated.
    """
    active = settings if cfg is None else cfg
    raw_backend = getattr(active, "storage_backend", None)
    if not isinstance(raw_backend, str):
        raise ValueError("STORAGE_BACKEND must be one of: local.")
    backend_name = raw_backend.strip().lower()
    if backend_name not in VALID_STORAGE_BACKENDS:
        raise ValueError(
            f"Unsupported STORAGE_BACKEND '{backend_name}'. Supported backends: local."
        )
    if backend_name == "local":
        return LocalFileStorage(active.upload_dir)
    raise ValueError(
        f"Unsupported STORAGE_BACKEND '{backend_name}'. Supported backends: local."
    )


def save_image(
    conversation_id: str,
    attachment_id: str,
    data: bytes,
    mime_type: str,
    *,
    storage: AttachmentStorage | None = None,
) -> tuple[str, str]:
    storage_key = build_attachment_storage_key(
        conversation_id=conversation_id,
        attachment_id=attachment_id,
        mime_type=mime_type,
    )
    backend = get_storage_backend() if storage is None else storage
    digest = backend.save(storage_key, data)
    return storage_key, digest


def read_image_bytes(
    storage_key: str,
    *,
    storage: AttachmentStorage | None = None,
) -> bytes:
    backend = get_storage_backend() if storage is None else storage
    return backend.read(storage_key)


def delete_image(
    storage_key: str,
    *,
    storage: AttachmentStorage | None = None,
) -> None:
    backend = get_storage_backend() if storage is None else storage
    backend.delete(storage_key)


def attachment_exists(
    storage_key: str,
    *,
    storage: AttachmentStorage | None = None,
) -> bool:
    backend = get_storage_backend() if storage is None else storage
    return backend.exists(storage_key)

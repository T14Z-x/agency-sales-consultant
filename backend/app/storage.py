from __future__ import annotations

import hashlib
import re
from pathlib import Path

from app.config import settings

ALLOWED_IMAGE_EXTENSIONS: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}

_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f]")


class StorageError(RuntimeError):
    """Raised when local attachment storage cannot read or write a file."""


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


def _upload_root() -> Path:
    root = Path(settings.upload_dir)
    if not root.is_absolute():
        root = Path(__file__).resolve().parents[2] / root
    return root.resolve()


def _resolve_safe_path(storage_key: str) -> Path:
    root = _upload_root()
    candidate = (root / storage_key).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as error:
        raise StorageError("Invalid attachment storage key.") from error
    return candidate


def save_image(
    conversation_id: str,
    attachment_id: str,
    data: bytes,
    mime_type: str,
) -> tuple[str, str]:
    if not _SAFE_SEGMENT_RE.match(conversation_id) or not _SAFE_SEGMENT_RE.match(
        attachment_id
    ):
        raise StorageError("Invalid conversation or attachment identifier.")
    extension = ALLOWED_IMAGE_EXTENSIONS.get(mime_type)
    if extension is None:
        raise StorageError(f"Unsupported image MIME type: {mime_type}")

    storage_key = f"{conversation_id}/{attachment_id}{extension}"
    target_path = _resolve_safe_path(storage_key)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_bytes(data)
    digest = hashlib.sha256(data).hexdigest()
    return storage_key, digest


def read_image_bytes(storage_key: str) -> bytes:
    target_path = _resolve_safe_path(storage_key)
    if not target_path.is_file():
        raise FileNotFoundError("Stored attachment file is missing.")
    return target_path.read_bytes()


def delete_image(storage_key: str) -> None:
    target_path = _resolve_safe_path(storage_key)
    if target_path.is_file():
        target_path.unlink()

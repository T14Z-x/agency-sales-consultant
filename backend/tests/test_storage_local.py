"""Focused tests for LocalFileStorage security, atomicity, and CRUD behavior (Phase 3D-3)."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

import pytest

from app.storage_interface import StorageError
from app.storage_local import LocalFileStorage

SAMPLE_BYTES = b"\x89PNG\r\n\x1a\n" + b"payload-data-12345"


def test_store_retrieve_exists_and_delete_existing_file(tmp_path):
    storage = LocalFileStorage(tmp_path / "uploads")
    key = "conv_01/att_01.png"

    assert storage.exists(key) is False
    digest = storage.save(key, SAMPLE_BYTES)
    assert digest == hashlib.sha256(SAMPLE_BYTES).hexdigest()
    assert storage.exists(key) is True
    assert storage.read(key) == SAMPLE_BYTES

    storage.delete(key)
    assert storage.exists(key) is False
    with pytest.raises(FileNotFoundError):
        storage.read(key)


def test_delete_missing_file_is_idempotent(tmp_path):
    storage = LocalFileStorage(tmp_path / "uploads")
    storage.delete("conv_01/does_not_exist.png")
    storage.delete("missing_single_segment.png")


@pytest.mark.parametrize(
    "bad_key",
    [
        "../outside.png",
        "conv/../../etc/passwd",
        "..",
        ".",
        "conv/./file.png",
        "/etc/passwd",
        "/tmp/absolute.png",
        "",
        "   ",
        "conv//file.png",
        "conv/file.png/",
        "/leading/slash.png",
        "conv\\backslash.png",
        "C:windows_drive.png",
        "conv/null\x00byte.png",
        "conv/newline\nfile.png",
        ".hidden.png",
        "conv/.hidden.png",
        "conv/has space.png",
        "a" * 256,
    ],
)
def test_invalid_absolute_and_traversal_keys_are_rejected_without_leaking_root_path(
    tmp_path, bad_key: str
):
    root = tmp_path / "secret_storage_root_999"
    storage = LocalFileStorage(root)

    for action in (
        lambda: storage.save(bad_key, SAMPLE_BYTES),
        lambda: storage.read(bad_key),
        lambda: storage.delete(bad_key),
        lambda: storage.exists(bad_key),
    ):
        with pytest.raises(StorageError) as exc_info:
            action()
        assert "secret_storage_root_999" not in str(exc_info.value)


def test_symlink_directory_and_file_escape_are_blocked(tmp_path):
    root = tmp_path / "uploads"
    outside = tmp_path / "outside"
    root.mkdir()
    outside.mkdir()
    outside_file = outside / "secret.txt"
    outside_file.write_bytes(b"TOP-SECRET-OUTSIDE-CONTENT")

    # 1) Symlinked directory inside storage root pointing outside
    symlink_dir = root / "linked_conv"
    symlink_dir.symlink_to(outside, target_is_directory=True)

    # 2) Symlinked file inside a normal directory pointing outside
    normal_dir = root / "conv_normal"
    normal_dir.mkdir()
    symlink_file = normal_dir / "linked.png"
    symlink_file.symlink_to(outside_file)

    storage = LocalFileStorage(root)

    for key in ("linked_conv/secret.txt", "linked_conv/new.png", "conv_normal/linked.png"):
        with pytest.raises(StorageError):
            storage.read(key)
        with pytest.raises(StorageError):
            storage.save(key, SAMPLE_BYTES)
        with pytest.raises(StorageError):
            storage.delete(key)
        with pytest.raises(StorageError):
            storage.exists(key)

    # Outside file must remain untouched
    assert outside_file.read_bytes() == b"TOP-SECRET-OUTSIDE-CONTENT"


def test_existing_storage_key_cannot_be_overwritten(tmp_path):
    storage = LocalFileStorage(tmp_path / "uploads")
    key = "conv_01/immutable.png"
    original = b"\x89PNG\r\n\x1a\nORIGINAL"
    replacement = b"\x89PNG\r\n\x1a\nOVERWRITE"

    storage.save(key, original)
    with pytest.raises(StorageError, match="already exists"):
        storage.save(key, replacement)

    assert storage.read(key) == original


def test_atomic_write_leaves_no_temp_files_on_success(tmp_path):
    root = tmp_path / "uploads"
    storage = LocalFileStorage(root)
    key = "conv_atomic/file.png"

    storage.save(key, SAMPLE_BYTES)
    all_files = [p.name for p in root.rglob("*") if p.is_file()]
    assert all_files == ["file.png"]


def test_temporary_file_cleaned_up_on_write_failure(monkeypatch, tmp_path):
    root = tmp_path / "uploads"
    storage = LocalFileStorage(root)
    key = "conv_fail/file.png"

    def _boom_link(_src, _dst):
        raise OSError("simulated disk full during atomic link")

    monkeypatch.setattr(os, "link", _boom_link)

    with pytest.raises(StorageError) as exc_info:
        storage.save(key, SAMPLE_BYTES)
    assert str(root) not in str(exc_info.value)

    # Neither temp file nor partial destination file may remain
    remaining = [p for p in root.rglob("*") if p.is_file()] if root.exists() else []
    assert remaining == []
    assert storage.exists(key) is False

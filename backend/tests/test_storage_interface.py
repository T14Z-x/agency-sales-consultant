"""Focused tests for the provider-independent AttachmentStorage contract and provider selection (Phase 3D-3)."""

from __future__ import annotations

import hashlib
import io
import json
import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import main as main_module
from app.config import Settings, settings as app_settings
from app.database import Base, get_db
from app.logging_config import UVICORN_LOGGERS, configure_logging
from app.models import MessageAttachment as MessageAttachmentRecord
from app.storage import (
    AttachmentStorage,
    StorageError,
    attachment_exists,
    build_attachment_storage_key,
    delete_image,
    get_storage_backend,
    read_image_bytes,
    save_image,
)
from app.storage_local import LocalFileStorage

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


class _InMemoryStorage:
    """Minimal in-memory AttachmentStorage used to prove facade independence from local disk."""

    def __init__(self) -> None:
        self.objects: dict[str, bytes] = {}

    def save(self, storage_key: str, data: bytes) -> str:
        if storage_key in self.objects:
            raise StorageError("Key already exists.")
        self.objects[storage_key] = data
        return hashlib.sha256(data).hexdigest()

    def read(self, storage_key: str) -> bytes:
        if storage_key not in self.objects:
            raise FileNotFoundError("Missing object.")
        return self.objects[storage_key]

    def delete(self, storage_key: str) -> None:
        self.objects.pop(storage_key, None)

    def exists(self, storage_key: str) -> bool:
        return storage_key in self.objects


def test_local_adapter_satisfies_attachment_storage_protocol(tmp_path):
    adapter = LocalFileStorage(tmp_path)
    assert isinstance(adapter, AttachmentStorage)
    assert isinstance(_InMemoryStorage(), AttachmentStorage)


def test_default_storage_backend_selects_local_storage(monkeypatch, tmp_path):
    monkeypatch.delenv("STORAGE_BACKEND", raising=False)
    cfg = Settings(_env_file=None, upload_dir=str(tmp_path / "uploads"))
    assert cfg.storage_backend == "local"

    backend = get_storage_backend(cfg)
    assert isinstance(backend, LocalFileStorage)
    assert isinstance(backend, AttachmentStorage)


def test_explicit_local_storage_backend_env_override(monkeypatch, tmp_path):
    monkeypatch.setenv("STORAGE_BACKEND", " LOCAL ")
    cfg = Settings(_env_file=None, upload_dir=str(tmp_path / "uploads"))
    assert cfg.storage_backend == "local"
    assert isinstance(get_storage_backend(cfg), LocalFileStorage)


@pytest.mark.parametrize("bad_backend", ["", "   ", "s3", "r2", "gcs", "azure", "memory"])
def test_unsupported_storage_backend_fails_validation(monkeypatch, bad_backend: str):
    monkeypatch.setenv("STORAGE_BACKEND", bad_backend)
    with pytest.raises((ValidationError, ValueError), match="STORAGE_BACKEND"):
        Settings(_env_file=None)


def test_get_storage_backend_and_lifespan_fail_fast_on_unsupported_backend(monkeypatch):
    bad_cfg = SimpleNamespace(storage_backend="s3", upload_dir="/tmp/unused")
    with pytest.raises(ValueError, match="Unsupported STORAGE_BACKEND"):
        get_storage_backend(bad_cfg)  # type: ignore[arg-type]

    monkeypatch.setattr(app_settings, "storage_backend", "s3")
    with pytest.raises(ValueError, match="Unsupported STORAGE_BACKEND"):
        with TestClient(main_module.app):
            pass


def test_storage_facade_works_with_custom_interface_without_filesystem():
    memory_storage = _InMemoryStorage()

    key, digest = save_image(
        conversation_id="conv_123",
        attachment_id="att_456",
        data=VALID_PNG_BYTES,
        mime_type="image/png",
        storage=memory_storage,
    )
    assert key == "conv_123/att_456.png"
    assert digest == hashlib.sha256(VALID_PNG_BYTES).hexdigest()
    assert attachment_exists(key, storage=memory_storage) is True
    assert read_image_bytes(key, storage=memory_storage) == VALID_PNG_BYTES

    delete_image(key, storage=memory_storage)
    assert attachment_exists(key, storage=memory_storage) is False
    # Idempotent delete on missing key
    delete_image(key, storage=memory_storage)
    with pytest.raises(FileNotFoundError):
        read_image_bytes(key, storage=memory_storage)


def test_build_attachment_storage_key_rejects_bad_ids_and_mime_types():
    with pytest.raises(StorageError):
        build_attachment_storage_key(
            conversation_id="../escape",
            attachment_id="att1",
            mime_type="image/png",
        )
    with pytest.raises(StorageError):
        build_attachment_storage_key(
            conversation_id="conv1",
            attachment_id="att/bad",
            mime_type="image/png",
        )
    with pytest.raises(StorageError):
        build_attachment_storage_key(
            conversation_id="conv1",
            attachment_id="att1",
            mime_type="application/pdf",
        )


@pytest.fixture
def _upload_tx_env(monkeypatch, tmp_path):
    """Isolated SQLite + temporary upload_dir + logging restoration fixture."""
    root_logger = logging.getLogger()
    prev_root_level = root_logger.level
    prev_root_handlers = list(root_logger.handlers)
    prev_uvicorn = {
        name: (
            logging.getLogger(name).level,
            list(logging.getLogger(name).handlers),
            logging.getLogger(name).propagate,
        )
        for name in UVICORN_LOGGERS
    }

    upload_dir = tmp_path / "uploads"
    monkeypatch.setattr(app_settings, "upload_dir", str(upload_dir))
    monkeypatch.setattr(app_settings, "rate_limit_enabled", False)

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    hooks: dict[str, object] = {
        "fail_flush": False,
        "fail_commit": False,
        "fail_rollback": False,
        "rollback_calls": 0,
    }

    def _override_db():
        db = SessionLocal()
        original_flush = db.flush
        original_commit = db.commit
        original_rollback = db.rollback

        def _hooked_flush(*args, **kwargs):
            if hooks["fail_flush"]:
                hooks["fail_flush"] = False
                raise OperationalError("INSERT", {}, Exception("db flush failure"))
            return original_flush(*args, **kwargs)

        def _hooked_commit():
            if hooks["fail_commit"]:
                hooks["fail_commit"] = False
                raise OperationalError("COMMIT", {}, Exception("connection lost on commit"))
            return original_commit()

        def _hooked_rollback():
            hooks["rollback_calls"] = int(hooks["rollback_calls"]) + 1
            if hooks["fail_rollback"]:
                hooks["fail_rollback"] = False
                raise RuntimeError("rollback transport error")
            return original_rollback()

        db.flush = _hooked_flush  # type: ignore[method-assign]
        db.commit = _hooked_commit  # type: ignore[method-assign]
        db.rollback = _hooked_rollback  # type: ignore[method-assign]
        try:
            yield db
        finally:
            db.close()

    main_module.app.dependency_overrides[get_db] = _override_db
    try:
        yield SessionLocal, upload_dir, hooks
    finally:
        main_module.app.dependency_overrides.pop(get_db, None)
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
        root_logger.setLevel(prev_root_level)
        root_logger.handlers[:] = prev_root_handlers
        for name, (level, handlers, propagate) in prev_uvicorn.items():
            uv_logger = logging.getLogger(name)
            uv_logger.setLevel(level)
            uv_logger.handlers[:] = handlers
            uv_logger.propagate = propagate


def test_upload_success_stores_file_commits_record_and_preserves_response_format(_upload_tx_env):
    SessionLocal, upload_dir, _ = _upload_tx_env

    with TestClient(main_module.app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("sample.png", VALID_PNG_BYTES, "image/png")},
        )
        assert res.status_code == 201
        body = res.json()
        assert set(body.keys()) == {
            "id",
            "conversation_id",
            "mime_type",
            "original_filename",
            "size_bytes",
            "url",
            "created_at",
        }
        assert body["conversation_id"] == conv_id
        assert body["mime_type"] == "image/png"
        assert body["original_filename"] == "sample.png"
        assert body["size_bytes"] == len(VALID_PNG_BYTES)
        assert body["url"] == f"/api/conversations/{conv_id}/attachments/{body['id']}"

    stored_files = [p for p in upload_dir.rglob("*") if p.is_file()]
    assert len(stored_files) == 1
    with SessionLocal() as db:
        row = db.scalar(
            select(MessageAttachmentRecord).where(MessageAttachmentRecord.id == body["id"])
        )
        assert row is not None
        assert row.size_bytes == len(VALID_PNG_BYTES)


def test_upload_flush_failure_rolls_back_and_cleans_up_new_file(_upload_tx_env):
    SessionLocal, upload_dir, hooks = _upload_tx_env

    with TestClient(main_module.app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        hooks["fail_flush"] = True
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("flush_fail.png", VALID_PNG_BYTES, "image/png")},
        )
        assert res.status_code == 503

    assert int(hooks["rollback_calls"]) >= 1
    leftover_files = [p for p in upload_dir.rglob("*") if p.is_file()] if upload_dir.exists() else []
    assert leftover_files == []
    with SessionLocal() as db:
        assert list(db.scalars(select(MessageAttachmentRecord)).all()) == []


def test_upload_flush_cleanup_and_rollback_failures_do_not_mask_original_exception(
    _upload_tx_env, monkeypatch
):
    _, upload_dir, hooks = _upload_tx_env
    delete_attempts: list[str] = []

    def _boom_delete(key: str) -> None:
        delete_attempts.append(key)
        raise StorageError("disk busy during cleanup")

    monkeypatch.setattr(main_module, "delete_image", _boom_delete)

    with TestClient(main_module.app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        hooks["fail_flush"] = True
        hooks["fail_rollback"] = True
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("flush_double_fail.png", VALID_PNG_BYTES, "image/png")},
        )
        # Original OperationalError must still reach FastAPI's 503 DB handler.
        assert res.status_code == 503

    assert len(delete_attempts) == 1
    assert upload_dir.exists()


def test_upload_commit_failure_retains_file_and_logs_safe_warning(_upload_tx_env):
    _, upload_dir, hooks = _upload_tx_env
    stream = io.StringIO()

    with TestClient(main_module.app) as client:
        configure_logging(
            Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
            stream=stream,
        )
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        hooks["fail_commit"] = True
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("secret_client_filename.png", VALID_PNG_BYTES, "image/png")},
        )
        assert res.status_code == 503

    # File MUST be retained because commit outcome is ambiguous.
    retained_files = [p for p in upload_dir.rglob("*") if p.is_file()]
    assert len(retained_files) == 1
    assert retained_files[0].read_bytes() == VALID_PNG_BYTES

    output = stream.getvalue()
    entries = [json.loads(line) for line in output.splitlines() if line.strip()]
    retained_logs = [
        e for e in entries if e.get("event") == "attachment_commit_uncertain_file_retained"
    ]
    assert len(retained_logs) == 1
    assert retained_logs[0]["error_type"] == "OperationalError"
    assert retained_logs[0]["conversation_id"] == conv_id
    assert "secret_client_filename.png" not in output
    assert str(upload_dir) not in output


def test_upload_commit_rollback_failure_does_not_mask_commit_exception_and_retains_file(
    _upload_tx_env,
):
    _, upload_dir, hooks = _upload_tx_env

    with TestClient(main_module.app) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]
        hooks["fail_commit"] = True
        hooks["fail_rollback"] = True
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("commit_rb_fail.png", VALID_PNG_BYTES, "image/png")},
        )
        assert res.status_code == 503

    retained_files = [p for p in upload_dir.rglob("*") if p.is_file()]
    assert len(retained_files) == 1


def test_upload_post_commit_failure_never_deletes_committed_file(_upload_tx_env, monkeypatch):
    SessionLocal, upload_dir, _ = _upload_tx_env

    with TestClient(main_module.app, raise_server_exceptions=False) as client:
        conv_id = client.post("/api/conversations", json={}).json()["id"]

        def _boom_response(**_kwargs):
            raise RuntimeError("post-commit serialization error")

        monkeypatch.setattr(main_module, "AttachmentUploadResponse", _boom_response)
        res = client.post(
            f"/api/conversations/{conv_id}/attachments",
            files={"file": ("post_commit.png", VALID_PNG_BYTES, "image/png")},
        )
        assert res.status_code == 500

    # Committed DB row AND stored file must both remain intact.
    retained_files = [p for p in upload_dir.rglob("*") if p.is_file()]
    assert len(retained_files) == 1
    with SessionLocal() as db:
        rows = list(db.scalars(select(MessageAttachmentRecord)).all())
        assert len(rows) == 1
        assert retained_files[0].read_bytes() == VALID_PNG_BYTES

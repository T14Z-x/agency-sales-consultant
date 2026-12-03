"""Tests for ISS-06 Phase 2: Backend Prompt Management API, Lifecycle, & Live Resolution."""

from concurrent.futures import ThreadPoolExecutor
import logging
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import llm_adapter
from app.admin_auth import hash_password
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AdminUser, AppSetting, AuditLog, PromptVersion
from app.prompts_manager import (
    KEY_ACTIVE_PROMPT_STYLE,
    KEY_ACTIVE_PROMPT_VERSION_ID,
    publish_prompt_version,
    resolve_active_prompt,
    rollback_prompt_version,
)


@pytest.fixture
def prompt_api_env(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    monkeypatch.setattr(settings, "rate_limit_enabled", False)
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", False)

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id="admin-1",
                    email="admin@agency.local",
                    password_hash=hash_password("SuperSecureAdmin123!"),
                    full_name="Agency Admin",
                    role="admin",
                    is_active=True,
                ),
                AdminUser(
                    id="op-1",
                    email="sales@agency.local",
                    password_hash=hash_password("SuperSecureSales123!"),
                    full_name="Sales Operator",
                    role="operator",
                    is_active=True,
                ),
            ]
        )
        db.commit()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield SessionLocal
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def _draft_payload(**overrides):
    base = {
        "title": "Consultative v2",
        "description": "Sharper discovery tone",
        "tone_instruction": "Warm, direct senior consultant tone. Ask one question.",
        "language_auto": "Match prospect language naturally.",
        "language_en": "Reply in crisp English.",
        "language_bn": "Reply in natural spoken Bangla.",
        "change_note": "Initial v2 draft",
    }
    base.update(overrides)
    return base


def test_prompt_permissions_and_csrf_enforcement(prompt_api_env):
    SessionLocal = prompt_api_env
    with SessionLocal() as db:
        db.add(
            PromptVersion(
                id="seed-human-1",
                style_key="human",
                version=1,
                title="Human v1",
                tone_instruction="Warm tone.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="draft",
            )
        )
        db.commit()

    # Unauthenticated -> 401
    with TestClient(app) as anon:
        assert anon.get("/api/admin/prompts").status_code == 401
        assert (
            anon.post("/api/admin/prompts/human/versions", json=_draft_payload()).status_code
            == 401
        )

    # Operator -> can GET, 403 on all mutations
    with TestClient(app) as op:
        op.post(
            "/api/admin/auth/login",
            json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
        )
        assert op.get("/api/admin/prompts").status_code == 200
        assert op.get("/api/admin/prompts/human").status_code == 200
        assert op.get("/api/admin/prompts/versions/seed-human-1").status_code == 200

        assert (
            op.post("/api/admin/prompts/human/versions", json=_draft_payload()).status_code
            == 403
        )
        assert (
            op.patch(
                "/api/admin/prompts/versions/seed-human-1",
                json={"title": "Blocked"},
            ).status_code
            == 403
        )
        assert op.post("/api/admin/prompts/versions/seed-human-1/validate").status_code == 403
        assert (
            op.post("/api/admin/prompts/versions/seed-human-1/preview", json={}).status_code
            == 403
        )
        assert (
            op.post("/api/admin/prompts/versions/seed-human-1/test", json={}).status_code
            == 403
        )
        assert op.post("/api/admin/prompts/versions/seed-human-1/approve").status_code == 403
        assert op.post("/api/admin/prompts/versions/seed-human-1/publish").status_code == 403
        assert op.post("/api/admin/prompts/versions/seed-human-1/rollback").status_code == 403

    # Admin with disallowed Origin -> 403 CSRF rejection
    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        csrf_res = admin.post(
            "/api/admin/prompts/human/versions",
            json=_draft_payload(),
            headers={"Origin": "https://evil.example"},
        )
        assert csrf_res.status_code == 403


def test_prompt_lifecycle_preview_test_approve_publish_rollback_and_live_chat(
    prompt_api_env, monkeypatch
):
    SessionLocal = prompt_api_env
    captured_instructions: list[str] = []

    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            captured_instructions.append(kwargs["system_instruction"])
            return SimpleNamespace(
                output_text='{"content":"Happy to help! What kind of site are you building?"}'
            )

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.settings, "llm_prompt_style", "human")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )

        # Validation failures
        assert (
            admin.post(
                "/api/admin/prompts/INVALID!/versions", json=_draft_payload()
            ).status_code
            == 422
        )
        assert (
            admin.post(
                "/api/admin/prompts/human/versions",
                json=_draft_payload(tone_instruction="   "),
            ).status_code
            == 422
        )
        assert (
            admin.post(
                "/api/admin/prompts/human/versions",
                json=_draft_payload(tone_instruction="x" * 8001),
            ).status_code
            == 422
        )

        # 1) Create v1 draft & publish it
        d1 = admin.post(
            "/api/admin/prompts/custom-sage/versions",
            json=_draft_payload(
                title="Sage v1",
                tone_instruction="UNIQUE_TONE_V1_MARKER",
            ),
        )
        assert d1.status_code == 201
        v1_id = d1.json()["id"]
        assert d1.json()["status"] == "draft"
        assert d1.json()["test_passed"] is False

        # Cannot approve before testing, cannot publish draft directly
        assert admin.post(f"/api/admin/prompts/versions/{v1_id}/approve").status_code == 409
        assert admin.post(f"/api/admin/prompts/versions/{v1_id}/publish").status_code == 409

        # Preview v1
        prev = admin.post(
            f"/api/admin/prompts/versions/{v1_id}/preview",
            json={
                "preferred_language": "en",
                "sample_sales_context": "Approved agency services: Business Website.",
                "has_image": True,
            },
        )
        assert prev.status_code == 200
        assembled = prev.json()["assembled_system_instruction"]
        assert "UNIQUE_TONE_V1_MARKER" in assembled
        assert "Reply in crisp English." in assembled
        assert llm_adapter.CORE_SYSTEM_RULES.strip() in assembled
        assert "Approved agency services: Business Website." in assembled
        assert "visual_summary" in assembled

        # Offline test v1
        t1 = admin.post(
            f"/api/admin/prompts/versions/{v1_id}/test",
            json={"run_live_test": False},
        )
        assert t1.status_code == 200
        assert t1.json()["test_passed"] is True
        assert t1.json()["live_test_executed"] is False

        # Editing draft resets test_passed -> False
        ed = admin.patch(
            f"/api/admin/prompts/versions/{v1_id}",
            json={"tone_instruction": "UNIQUE_TONE_V1_EDITED"},
        )
        assert ed.status_code == 200
        assert ed.json()["test_passed"] is False
        assert admin.post(f"/api/admin/prompts/versions/{v1_id}/approve").status_code == 409

        # Re-test, approve, publish v1
        assert (
            admin.post(
                f"/api/admin/prompts/versions/{v1_id}/test",
                json={"run_live_test": False},
            ).json()["test_passed"]
            is True
        )
        ap1 = admin.post(f"/api/admin/prompts/versions/{v1_id}/approve")
        assert ap1.status_code == 200
        assert ap1.json()["status"] == "approved"

        # Non-draft cannot be edited
        assert (
            admin.patch(
                f"/api/admin/prompts/versions/{v1_id}",
                json={"title": "Cannot edit approved"},
            ).status_code
            == 409
        )

        pub1 = admin.post(f"/api/admin/prompts/versions/{v1_id}/publish")
        assert pub1.status_code == 200
        assert pub1.json()["status"] == "published"

        # 2) Live visitor chat immediately resolves v1 from DB without restart
        with TestClient(app) as visitor:
            conv_id = visitor.post("/api/conversations", json={}).json()["id"]
            msg1 = visitor.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "p-1", "content": "Hello!"},
            )
            assert msg1.status_code == 200
            assert "UNIQUE_TONE_V1_EDITED" in captured_instructions[-1]
            assert llm_adapter.CORE_SYSTEM_RULES.strip() in captured_instructions[-1]

        # 3) Create, test, approve, publish v2 -> v1 archived, live chat uses v2
        d2 = admin.post(
            "/api/admin/prompts/custom-sage/versions",
            json=_draft_payload(
                title="Sage v2",
                tone_instruction="UNIQUE_TONE_V2_MARKER",
            ),
        )
        v2_id = d2.json()["id"]
        # Cannot roll back to an untested draft
        assert admin.post(f"/api/admin/prompts/versions/{v2_id}/rollback").status_code == 409

        admin.post(
            f"/api/admin/prompts/versions/{v2_id}/test",
            json={"run_live_test": False},
        )
        admin.post(f"/api/admin/prompts/versions/{v2_id}/approve")
        pub2 = admin.post(f"/api/admin/prompts/versions/{v2_id}/publish")
        assert pub2.status_code == 200
        assert pub2.json()["status"] == "published"

        with TestClient(app) as visitor:
            conv_id2 = visitor.post("/api/conversations", json={}).json()["id"]
            visitor.post(
                f"/api/conversations/{conv_id2}/messages",
                json={"client_message_id": "p-2", "content": "Hi again!"},
            )
            assert "UNIQUE_TONE_V2_MARKER" in captured_instructions[-1]

        # 4) Roll back to v1 -> v1 restored immediately, v2 archived
        rb = admin.post(f"/api/admin/prompts/versions/{v1_id}/rollback")
        assert rb.status_code == 200
        assert rb.json()["status"] == "published"
        assert admin.get(f"/api/admin/prompts/versions/{v2_id}").json()["status"] == "archived"

        with TestClient(app) as visitor:
            conv_id3 = visitor.post("/api/conversations", json={}).json()["id"]
            visitor.post(
                f"/api/conversations/{conv_id3}/messages",
                json={"client_message_id": "p-3", "content": "Checking rollback"},
            )
            assert "UNIQUE_TONE_V1_EDITED" in captured_instructions[-1]

        # Audit logs recorded separate approval, publish, and rollback events
        with SessionLocal() as db:
            actions = list(db.scalars(select(AuditLog.action)).all())
            assert "prompt.draft_created" in actions
            assert "prompt.draft_updated" in actions
            assert "prompt.previewed" in actions
            assert "prompt.tested" in actions
            assert "prompt.approved" in actions
            assert "prompt.published" in actions
            assert "prompt.rolled_back" in actions


def test_optional_live_test_blocked_without_api_key_and_safe_fallback(
    prompt_api_env, monkeypatch
):
    SessionLocal = prompt_api_env
    monkeypatch.setattr(settings, "llm_api_key", "")

    with SessionLocal() as db:
        db.add(
            PromptVersion(
                id="draft-only-1",
                style_key="human",
                version=1,
                title="Untested draft",
                tone_instruction="Draft.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="draft",
                validation_passed=True,
                test_passed=False,
            )
        )
        # Even if app_settings points to a draft, resolve_active_prompt fails safe -> None
        db.add(AppSetting(key=KEY_ACTIVE_PROMPT_VERSION_ID, value="draft-only-1"))
        db.commit()
        assert resolve_active_prompt(db) is None

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        res = admin.post(
            "/api/admin/prompts/versions/draft-only-1/test",
            json={"run_live_test": True},
        )
        assert res.status_code == 503


def test_concurrent_publishing_leaves_single_published_and_consistent_pointer(
    tmp_path: Path,
):
    db_file = tmp_path / "concurrent_prompts.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add(
            AdminUser(
                id="admin-1",
                email="admin@agency.local",
                password_hash=hash_password("SuperSecureAdmin123!"),
                full_name="Admin",
                role="admin",
                is_active=True,
            )
        )
        for idx in (1, 2):
            db.add(
                PromptVersion(
                    id=f"pv-{idx}",
                    style_key="human",
                    version=idx,
                    title=f"Human v{idx}",
                    tone_instruction=f"Tone {idx}.",
                    language_auto="Auto.",
                    language_en="EN.",
                    language_bn="BN.",
                    status="approved",
                    validation_passed=True,
                    test_passed=True,
                )
            )
        db.commit()

    def worker(vid: str):
        with SessionLocal() as db:
            try:
                publish_prompt_version(db, version_id=vid, actor_user_id="admin-1")
                db.commit()
                return "ok"
            except Exception as err:
                db.rollback()
                return f"err:{type(err).__name__}"

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(worker, ["pv-1", "pv-2"]))

    assert "ok" in results
    with SessionLocal() as db:
        published = list(
            db.scalars(
                select(PromptVersion).where(PromptVersion.status == "published")
            ).all()
        )
        assert len(published) == 1
        ptr = db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID)
        style_ptr = db.get(AppSetting, KEY_ACTIVE_PROMPT_STYLE)
        assert ptr is not None and ptr.value == published[0].id
        assert style_ptr is not None and style_ptr.value == published[0].style_key

    engine.dispose()


def test_first_publish_integrity_error_returns_409_and_rolls_back(
    prompt_api_env, monkeypatch
):
    SessionLocal = prompt_api_env
    with SessionLocal() as db:
        db.add(
            PromptVersion(
                id="approved-first",
                style_key="human",
                version=1,
                title="First approved",
                tone_instruction="Warm tone.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="approved",
                validation_passed=True,
                test_passed=True,
            )
        )
        db.commit()

    def raise_integrity_error(*args, **kwargs):
        raise IntegrityError("INSERT INTO app_settings", {}, Exception("duplicate key"))

    monkeypatch.setattr("app.admin_routes.publish_prompt_version", raise_integrity_error)

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        res = admin.post("/api/admin/prompts/versions/approved-first/publish")
        assert res.status_code == 409
        assert "conflict" in res.json()["detail"].lower()

    with SessionLocal() as db:
        row = db.get(PromptVersion, "approved-first")
        assert row is not None
        assert row.status == "approved"
        assert db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID) is None


def test_fallback_logging_overview_visibility_and_core_rules_preserved(
    prompt_api_env, monkeypatch, caplog
):
    SessionLocal = prompt_api_env
    captured_instructions: list[str] = []

    class FakeClient:
        def __init__(self, **kwargs):
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            captured_instructions.append(kwargs["system_instruction"])
            return SimpleNamespace(
                output_text='{"content":"Tell me about your website goals."}'
            )

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "test-key")
    monkeypatch.setattr(llm_adapter.settings, "llm_prompt_style", "human")
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    # 1) Unconfigured active prompt -> overview reports fallback_active=True
    with TestClient(app) as op:
        op.post(
            "/api/admin/auth/login",
            json={"email": "sales@agency.local", "password": "SuperSecureSales123!"},
        )
        ov1 = op.get("/api/admin/prompts")
        assert ov1.status_code == 200
        assert ov1.json()["fallback_active"] is True
        assert "fallback" in (ov1.json()["fallback_reason"] or "").lower()

    # 2) Invalid pointer (non-existent ID) logs warning without sensitive info, preserves CORE_SYSTEM_RULES
    with SessionLocal() as db:
        db.add(AppSetting(key=KEY_ACTIVE_PROMPT_VERSION_ID, value="missing-id-999"))
        db.commit()

    with caplog.at_level(logging.WARNING, logger="app.prompts_manager"):
        with TestClient(app) as visitor:
            conv_id = visitor.post("/api/conversations", json={}).json()["id"]
            res = visitor.post(
                f"/api/conversations/{conv_id}/messages",
                json={"client_message_id": "fb-1", "content": "Need a website"},
            )
            assert res.status_code == 200
            assert llm_adapter.CORE_SYSTEM_RULES.strip() in captured_instructions[-1]
    assert any("missing-id-999" in rec.message for rec in caplog.records)

    # 3) Database error in resolve_active_prompt logs warning and does not leak SQL trace to overview
    class BrokenDB:
        def get(self, *args, **kwargs):
            raise OperationalError("SELECT 1", {}, Exception("sensitive-db-host:5432"))

    caplog.clear()
    with caplog.at_level(logging.WARNING, logger="app.prompts_manager"):
        assert resolve_active_prompt(BrokenDB()) is None
    assert any("OperationalError" in rec.message for rec in caplog.records)
    assert all("sensitive-db-host" not in rec.message for rec in caplog.records)

    # 4) Valid published prompt -> overview reports fallback_active=False
    with SessionLocal() as db:
        db.add(
            PromptVersion(
                id="pub-valid-1",
                style_key="human",
                version=1,
                title="Published Human",
                tone_instruction="Warm valid tone.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="approved",
                validation_passed=True,
                test_passed=True,
            )
        )
        db.commit()

    with TestClient(app) as admin:
        admin.post(
            "/api/admin/auth/login",
            json={"email": "admin@agency.local", "password": "SuperSecureAdmin123!"},
        )
        assert (
            admin.post("/api/admin/prompts/versions/pub-valid-1/publish").status_code
            == 200
        )
        ov2 = admin.get("/api/admin/prompts")
        assert ov2.status_code == 200
        assert ov2.json()["fallback_active"] is False
        assert ov2.json()["fallback_reason"] is None
        assert ov2.json()["active_version_id"] == "pub-valid-1"


def test_partial_unique_index_and_concurrent_publish_and_rollback(tmp_path: Path):
    from datetime import datetime, timezone

    db_file = tmp_path / "concurrent_prompts_full.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    with SessionLocal() as db:
        db.add(
            AdminUser(
                id="admin-1",
                email="admin@agency.local",
                password_hash=hash_password("SuperSecureAdmin123!"),
                full_name="Admin",
                role="admin",
                is_active=True,
            )
        )
        # 1) Partial unique index rejects two published rows for the same style_key
        db.add(
            PromptVersion(
                id="dup-pub-1",
                style_key="classic",
                version=1,
                title="Classic 1",
                tone_instruction="Tone 1.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="published",
                validation_passed=True,
                test_passed=True,
                published_at=datetime.now(timezone.utc),
            )
        )
        db.commit()
        db.add(
            PromptVersion(
                id="dup-pub-2",
                style_key="classic",
                version=2,
                title="Classic 2",
                tone_instruction="Tone 2.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="published",
                validation_passed=True,
                test_passed=True,
                published_at=datetime.now(timezone.utc),
            )
        )
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()

        # 2) Concurrent publish when a published version already exists (human v1 published, v2 & v3 race)
        db.add(
            PromptVersion(
                id="h-v1",
                style_key="human",
                version=1,
                title="Human v1",
                tone_instruction="Tone 1.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="published",
                validation_passed=True,
                test_passed=True,
                published_at=datetime.now(timezone.utc),
            )
        )
        for idx in (2, 3):
            db.add(
                PromptVersion(
                    id=f"h-v{idx}",
                    style_key="human",
                    version=idx,
                    title=f"Human v{idx}",
                    tone_instruction=f"Tone {idx}.",
                    language_auto="Auto.",
                    language_en="EN.",
                    language_bn="BN.",
                    status="approved",
                    validation_passed=True,
                    test_passed=True,
                )
            )
        db.commit()

    def pub_worker(vid: str):
        with SessionLocal() as db:
            try:
                publish_prompt_version(db, version_id=vid, actor_user_id="admin-1")
                db.commit()
                return "ok"
            except Exception as err:
                db.rollback()
                return f"err:{type(err).__name__}"

    with ThreadPoolExecutor(max_workers=2) as pool:
        res_pub = list(pool.map(pub_worker, ["h-v2", "h-v3"]))
    assert "ok" in res_pub

    with SessionLocal() as db:
        human_published = list(
            db.scalars(
                select(PromptVersion).where(
                    PromptVersion.style_key == "human",
                    PromptVersion.status == "published",
                )
            ).all()
        )
        assert len(human_published) == 1
        ptr = db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID)
        assert ptr is not None and ptr.value == human_published[0].id

        # 3) Concurrent rollback to h-v1 vs publish of h-v4
        db.add(
            PromptVersion(
                id="h-v4",
                style_key="human",
                version=4,
                title="Human v4",
                tone_instruction="Tone 4.",
                language_auto="Auto.",
                language_en="EN.",
                language_bn="BN.",
                status="approved",
                validation_passed=True,
                test_passed=True,
            )
        )
        db.commit()

    def rb_worker():
        with SessionLocal() as db:
            try:
                rollback_prompt_version(db, version_id="h-v1", actor_user_id="admin-1")
                db.commit()
                return "ok"
            except Exception as err:
                db.rollback()
                return f"err:{type(err).__name__}"

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(rb_worker)
        f2 = pool.submit(pub_worker, "h-v4")
        res_mix = [f1.result(), f2.result()]
    assert "ok" in res_mix

    with SessionLocal() as db:
        all_published = list(
            db.scalars(
                select(PromptVersion).where(PromptVersion.status == "published")
            ).all()
        )
        assert len(all_published) == 1
        ptr = db.get(AppSetting, KEY_ACTIVE_PROMPT_VERSION_ID)
        assert ptr is not None and ptr.value == all_published[0].id

    engine.dispose()

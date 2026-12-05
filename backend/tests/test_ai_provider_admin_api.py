"""Tests for Admin AI Provider Configuration & Connectivity API."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient
from google.genai import errors as genai_errors
import httpx2
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import ai_config, llm_adapter
from app.admin_auth import hash_password
from app.ai_config import (
    create_connection_verification_token,
    resolve_runtime_ai_config,
    store_encrypted_provider_credential,
)
from app.ai_credentials_crypto import decrypt_api_key, generate_encryption_key
from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import AIProviderCredential, AdminUser, AuditLog


def _fake_test_client(monkeypatch, handler):
    captured: list[dict] = []

    class FakeModels:
        def get(self, *, model: str, config=None):
            return handler(model)

    class FakeClient:
        def __init__(self, **kwargs):
            captured.append(kwargs)
            self.models = FakeModels()

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(ai_config.genai, "Client", FakeClient)
    return captured


@pytest.fixture
def ai_admin_env(monkeypatch):
    enc_key = generate_encryption_key()
    monkeypatch.setattr(settings, "llm_provider", "google")
    monkeypatch.setattr(settings, "llm_model", "gemini-3.1-flash-lite")
    monkeypatch.setattr(settings, "llm_api_key", "AIzaSyEnvFallbackKey1234567890ABCD")
    monkeypatch.setattr(settings, "ai_credentials_encryption_key", enc_key)
    monkeypatch.setattr(settings, "rate_limit_enabled", True)
    monkeypatch.setattr(settings, "rl_ai_config_test_limit", 50)
    monkeypatch.setattr(settings, "rl_ai_config_test_window_seconds", 600)
    monkeypatch.setattr(settings, "ai_spending_protection_enabled", False)

    test_engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=test_engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)

    with SessionLocal() as db:
        db.add_all(
            [
                AdminUser(
                    id="admin-1",
                    email="admin@agency.local",
                    password_hash=hash_password("SuperSecureAdmin123!"),
                    full_name="Primary Admin",
                    role="admin",
                    is_active=True,
                ),
                AdminUser(
                    id="admin-2",
                    email="admin2@agency.local",
                    password_hash=hash_password("SuperSecureAdminTwo123!"),
                    full_name="Second Admin",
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
    try:
        yield SessionLocal, enc_key
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=test_engine)
        test_engine.dispose()


def _login(client: TestClient, email: str, password: str) -> None:
    res = client.post(
        "/api/admin/auth/login",
        json={"email": email, "password": password},
    )
    assert res.status_code == 200


def test_ai_config_rbac_and_origin_enforcement(ai_admin_env):
    # 1. Unauthenticated requests -> 401 across all 5 endpoints
    with TestClient(app) as anon:
        assert anon.get("/api/admin/ai-config").status_code == 401
        assert (
            anon.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": "AIzaSyValidCandidateKey123456"},
            ).status_code
            == 401
        )
        assert (
            anon.post(
                "/api/admin/ai-config/credentials",
                json={
                    "api_key": "AIzaSyValidCandidateKey123456",
                    "verification_token": "1234567890." + ("a" * 64),
                },
            ).status_code
            == 401
        )
        assert (
            anon.patch(
                "/api/admin/ai-config/model",
                json={"model": "gemini-2.5-flash"},
            ).status_code
            == 401
        )
        assert anon.get("/api/admin/ai-config/audit-history").status_code == 401

    # 2. Operators -> 403 across all 5 endpoints (must never read or mutate secrets)
    with TestClient(app) as op_client:
        _login(op_client, "sales@agency.local", "SuperSecureSales123!")
        assert op_client.get("/api/admin/ai-config").status_code == 403
        assert (
            op_client.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": "AIzaSyValidCandidateKey123456"},
            ).status_code
            == 403
        )
        assert (
            op_client.post(
                "/api/admin/ai-config/credentials",
                json={
                    "api_key": "AIzaSyValidCandidateKey123456",
                    "verification_token": "1234567890." + ("a" * 64),
                },
            ).status_code
            == 403
        )
        assert (
            op_client.patch(
                "/api/admin/ai-config/model",
                json={"model": "gemini-2.5-flash"},
            ).status_code
            == 403
        )
        assert op_client.get("/api/admin/ai-config/audit-history").status_code == 403

    # 3. Untrusted Origin -> 403 on all mutation endpoints
    with TestClient(app) as admin_client:
        _login(admin_client, "admin@agency.local", "SuperSecureAdmin123!")
        bad_headers = {"Origin": "https://attacker.example.com"}
        assert (
            admin_client.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": "AIzaSyValidCandidateKey123456"},
                headers=bad_headers,
            ).status_code
            == 403
        )
        assert (
            admin_client.post(
                "/api/admin/ai-config/credentials",
                json={
                    "api_key": "AIzaSyValidCandidateKey123456",
                    "verification_token": "1234567890." + ("a" * 64),
                },
                headers=bad_headers,
            ).status_code
            == 403
        )
        assert (
            admin_client.patch(
                "/api/admin/ai-config/model",
                json={"model": "gemini-2.5-flash"},
                headers=bad_headers,
            ).status_code
            == 403
        )


def test_ai_config_status_and_invalid_candidate_key_sanitization(ai_admin_env):
    with TestClient(app) as admin_client:
        _login(admin_client, "admin@agency.local", "SuperSecureAdmin123!")

        # Initial status reflects env fallback accurately as configured_untested (never falsely connected)
        status_res = admin_client.get("/api/admin/ai-config")
        assert status_res.status_code == 200
        body = status_res.json()
        assert body["provider"] == "google"
        assert body["model"] == "gemini-3.1-flash-lite"
        assert body["model_source"] == "environment"
        assert body["api_key_configured"] is True
        assert body["api_key_source"] == "environment"
        assert body["masked_api_key"] == "AIza••••ABCD"
        assert body["connection_status"] == "configured_untested"
        assert "AIzaSyEnvFallbackKey" not in status_res.text

        # Missing / short / oversized / whitespace / control chars rejected without echoing secret
        bad_keys = [
            "",
            "   ",
            "short-secret-12",
            "AIzaSy has space 1234567890",
            "AIzaSyBad\nLine1234567890",
            "x" * 257,
        ]
        for bad_key in bad_keys:
            res = admin_client.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": bad_key},
            )
            assert res.status_code == 422
            if bad_key.strip():
                assert bad_key.strip() not in res.text


def test_connection_test_categories_never_overwrite_active_credentials_and_rate_limit(
    ai_admin_env, monkeypatch, caplog
):
    SessionLocal, _ = ai_admin_env
    candidate = "AIzaSyCandidateSecretKey99887766"

    with SessionLocal() as db:
        store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key="AIzaSyExistingWorkingKey11223344",
            updated_by="admin-1",
            last_tested_at=datetime.now(timezone.utc),
            last_test_status="passed",
        )
        db.commit()

    caplog.set_level(logging.INFO)
    scenarios = [
        (
            "invalid_credentials",
            lambda _m: (_ for _ in ()).throw(
                genai_errors.APIError(
                    401,
                    {"error": {"message": f"API key not valid: {candidate}"}},
                )
            ),
        ),
        (
            "model_unavailable",
            lambda _m: (_ for _ in ()).throw(
                genai_errors.APIError(404, {"error": {"message": "Not found"}})
            ),
        ),
        (
            "rate_limited",
            lambda _m: (_ for _ in ()).throw(
                genai_errors.APIError(429, {"error": {"message": "Quota exceeded"}})
            ),
        ),
        (
            "service_unavailable",
            lambda _m: (_ for _ in ()).throw(
                genai_errors.APIError(503, {"error": {"message": "Backend error"}})
            ),
        ),
        (
            "timeout",
            lambda _m: (_ for _ in ()).throw(
                httpx2.ReadTimeout("timed out reading Gemini response")
            ),
        ),
        (
            "service_unavailable",
            lambda _m: (_ for _ in ()).throw(
                httpx2.ConnectError("connection refused")
            ),
        ),
    ]

    with TestClient(app) as admin_client:
        _login(admin_client, "admin@agency.local", "SuperSecureAdmin123!")

        for expected_category, handler in scenarios:
            captured_clients = _fake_test_client(monkeypatch, handler)
            res = admin_client.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": candidate, "model": "gemini-2.5-flash"},
            )
            assert res.status_code == 200
            data = res.json()
            assert data["ok"] is False
            assert data["status"] == "failed"
            assert data["category"] == expected_category
            assert data["verification_token"] is None
            assert candidate not in res.text
            # Ensure bounded single-attempt timeout <= 10s was passed
            assert captured_clients[0]["http_options"].timeout == 10000
            assert captured_clients[0]["http_options"].retry_options.attempts == 1

        # Existing active DB credential MUST remain completely intact
        with SessionLocal() as db:
            cfg = resolve_runtime_ai_config(db)
            assert cfg.api_key == "AIzaSyExistingWorkingKey11223344"
            assert cfg.api_key_source == "database"
            cred_row = db.get(AIProviderCredential, "google")
            assert cred_row is not None
            assert cred_row.last_test_status == "passed"

        # Test endpoint rate limiting (429 + Retry-After)
        monkeypatch.setattr(settings, "rl_ai_config_test_limit", 2)
        _fake_test_client(monkeypatch, lambda m: SimpleNamespace(name=m))
        with TestClient(app) as second_client:
            _login(second_client, "admin2@agency.local", "SuperSecureAdminTwo123!")
            assert (
                second_client.post(
                    "/api/admin/ai-config/test-connection",
                    json={"api_key": candidate},
                ).status_code
                == 200
            )
            assert (
                second_client.post(
                    "/api/admin/ai-config/test-connection",
                    json={"api_key": candidate},
                ).status_code
                == 200
            )
            limited = second_client.post(
                "/api/admin/ai-config/test-connection",
                json={"api_key": candidate},
            )
            assert limited.status_code == 429
            assert "Retry-After" in limited.headers

    assert candidate not in caplog.text
    assert "AIzaSyExistingWorkingKey11223344" not in caplog.text


def test_test_before_activate_mismatch_expiry_and_encryption_requirements(
    ai_admin_env, monkeypatch, caplog
):
    SessionLocal, enc_key = ai_admin_env
    tested_key = "AIzaSyTestedReplacementKey55667788"
    other_key = "AIzaSyDifferentUntestedKey99001122"
    _fake_test_client(monkeypatch, lambda m: SimpleNamespace(name=m))

    caplog.set_level(logging.INFO)
    with TestClient(app) as admin_client:
        _login(admin_client, "admin@agency.local", "SuperSecureAdmin123!")

        # Passing test returns token WITHOUT saving/activating tested_key
        test_res = admin_client.post(
            "/api/admin/ai-config/test-connection",
            json={"api_key": tested_key, "model": "gemini-2.5-flash"},
        )
        assert test_res.status_code == 200
        test_data = test_res.json()
        assert test_data["ok"] is True
        assert test_data["status"] == "passed"
        token = test_data["verification_token"]
        assert token

        with SessionLocal() as db:
            assert db.get(AIProviderCredential, "google") is None
            assert resolve_runtime_ai_config(db).api_key_source == "environment"

        # 1) Attempting to activate a DIFFERENT key with tested_key's token -> 400
        mismatch_key = admin_client.post(
            "/api/admin/ai-config/credentials",
            json={
                "api_key": other_key,
                "model": "gemini-2.5-flash",
                "verification_token": token,
            },
        )
        assert mismatch_key.status_code == 400

        # 2) Attempting to activate with a DIFFERENT model than tested -> 400
        mismatch_model = admin_client.post(
            "/api/admin/ai-config/credentials",
            json={
                "api_key": tested_key,
                "model": "gemini-2.5-pro",
                "verification_token": token,
            },
        )
        assert mismatch_model.status_code == 400

        # 3) Expired verification token -> 400
        expired_token = create_connection_verification_token(
            actor_user_id="admin-1",
            provider="google",
            model="gemini-2.5-flash",
            api_key=tested_key,
            tested_at=datetime.now(timezone.utc) - timedelta(minutes=30),
        )
        expired_res = admin_client.post(
            "/api/admin/ai-config/credentials",
            json={
                "api_key": tested_key,
                "model": "gemini-2.5-flash",
                "verification_token": expired_token,
            },
        )
        assert expired_res.status_code == 400

        # 4) Token minted by admin-1 cannot be used by admin-2 -> 400
        with TestClient(app) as second_client:
            _login(second_client, "admin2@agency.local", "SuperSecureAdminTwo123!")
            wrong_actor = second_client.post(
                "/api/admin/ai-config/credentials",
                json={
                    "api_key": tested_key,
                    "model": "gemini-2.5-flash",
                    "verification_token": token,
                },
            )
            assert wrong_actor.status_code == 400

        # 5) Missing encryption key fails closed (503), never stores plaintext
        monkeypatch.setattr(settings, "ai_credentials_encryption_key", "")
        no_enc = admin_client.post(
            "/api/admin/ai-config/credentials",
            json={
                "api_key": tested_key,
                "model": "gemini-2.5-flash",
                "verification_token": token,
            },
        )
        assert no_enc.status_code == 503
        with SessionLocal() as db:
            assert db.get(AIProviderCredential, "google") is None

        # Restore encryption key -> activation succeeds atomically
        monkeypatch.setattr(settings, "ai_credentials_encryption_key", enc_key)
        act_res = admin_client.post(
            "/api/admin/ai-config/credentials",
            json={
                "api_key": tested_key,
                "model": "gemini-2.5-flash",
                "verification_token": token,
            },
        )
        assert act_res.status_code == 200
        act_data = act_res.json()
        assert act_data["api_key_configured"] is True
        assert act_data["api_key_source"] == "database"
        assert act_data["masked_api_key"] == "AIza••••7788"
        assert act_data["connection_status"] == "tested_passed"
        assert act_data["credential_last_test_status"] == "passed"
        assert act_data["model"] == "gemini-2.5-flash"
        assert act_data["model_source"] == "database"
        assert tested_key not in act_res.text

        # Verify encrypted DB row & immediate runtime usage via llm_adapter.generate_reply
        with SessionLocal() as db:
            row = db.get(AIProviderCredential, "google")
            assert row is not None
            assert row.encrypted_api_key != tested_key
            assert decrypt_api_key(row.encrypted_api_key, encryption_key=enc_key) == tested_key

            observed: dict[str, str | None] = {}

            class FakeReplyClient:
                def __init__(self, **kwargs):
                    observed["api_key"] = kwargs.get("api_key")
                    self.interactions = self

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def create(self, **kwargs):
                    observed["model"] = kwargs.get("model")
                    return SimpleNamespace(
                        output_text='{"content":"Activated key works."}'
                    )

            monkeypatch.setattr(llm_adapter.genai, "Client", FakeReplyClient)
            reply = llm_adapter.generate_reply([("user", "Hello")], db=db)
            assert reply == "Activated key works."
            assert observed == {"api_key": tested_key, "model": "gemini-2.5-flash"}

    assert tested_key not in caplog.text
    assert other_key not in caplog.text
    assert enc_key not in caplog.text


def test_model_update_audit_filtering_atomicity_and_secret_safety(
    ai_admin_env, monkeypatch
):
    SessionLocal, enc_key = ai_admin_env
    _fake_test_client(monkeypatch, lambda m: SimpleNamespace(name=m))
    original_key = "AIzaSyExistingTestedKey1234567890"
    with SessionLocal() as db:
        store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key=original_key,
            updated_by="admin-1",
            last_tested_at=datetime.now(timezone.utc),
            last_test_status="passed",
        )
        db.commit()

    with TestClient(app) as admin_client:
        _login(admin_client, "admin@agency.local", "SuperSecureAdmin123!")

        # Unapproved / arbitrary model rejected (422)
        bad_model = admin_client.patch(
            "/api/admin/ai-config/model",
            json={"model": "gpt-4o-arbitrary"},
        )
        assert bad_model.status_code == 422

        # Approved model change succeeds and writes audit event
        ok_model = admin_client.patch(
            "/api/admin/ai-config/model",
            json={"model": "gemini-2.5-pro"},
        )
        assert ok_model.status_code == 200
        assert ok_model.json()["model"] == "gemini-2.5-pro"
        assert ok_model.json()["model_source"] == "database"
        assert ok_model.json()["connection_status"] == "configured_untested"
        assert ok_model.json()["credential_last_tested_at"] is None

        # Repeating same model is a no-op with zero duplicate audit log
        noop_model = admin_client.patch(
            "/api/admin/ai-config/model",
            json={"model": "gemini-2.5-pro"},
        )
        assert noop_model.status_code == 200

        # Audit history filters out admin.login and unrelated ai_usage.* events
        assert (
            admin_client.patch(
                "/api/admin/ai-usage/settings",
                json={"daily_cap_usd": 12.0},
            ).status_code
            == 200
        )

        # Simulate audit failure during activation -> rolls back credential row cleanly
        candidate = "AIzaSyRollbackTestKey1234567890"
        token = admin_client.post(
            "/api/admin/ai-config/test-connection",
            json={"api_key": candidate, "model": "gemini-2.5-pro"},
        ).json()["verification_token"]

        with TestClient(app, raise_server_exceptions=False) as fail_client:
            _login(fail_client, "admin@agency.local", "SuperSecureAdmin123!")
            with monkeypatch.context() as mp:
                mp.setattr(
                    "app.admin_routes.record_audit_event",
                    lambda *_a, **_kw: (_ for _ in ()).throw(
                        RuntimeError("audit insert failed")
                    ),
                )
                fail_res = fail_client.post(
                    "/api/admin/ai-config/credentials",
                    json={
                        "api_key": candidate,
                        "model": "gemini-2.5-pro",
                        "verification_token": token,
                    },
                )
                assert fail_res.status_code == 500

        with SessionLocal() as db:
            row = db.get(AIProviderCredential, "google")
            assert row is not None
            assert decrypt_api_key(row.encrypted_api_key, encryption_key=enc_key) == original_key

        history_res = admin_client.get("/api/admin/ai-config/audit-history")
        assert history_res.status_code == 200
        history = history_res.json()
        # 1 model_update + 1 connection_test = 2 (admin.login, ai_usage.settings_update, failed activation excluded)
        assert history["total"] == 2
        actions = [item["action"] for item in history["items"]]
        assert actions == ["ai_config.connection_test", "ai_config.model_update"]
        assert history["items"][1]["metadata"]["changes"]["model"] == {
            "previous": "gemini-3.1-flash-lite",
            "new": "gemini-2.5-pro",
        }

        # Verify no credentials or encryption keys leaked in audit metadata
        audit_dump = history_res.text
        assert candidate not in audit_dump
        assert enc_key not in audit_dump
        assert "AIzaSyEnvFallbackKey" not in audit_dump

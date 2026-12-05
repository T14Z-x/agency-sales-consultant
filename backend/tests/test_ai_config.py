"""Unit tests for Phase 4.1 secure AI credential encryption and runtime model resolution."""

from __future__ import annotations

import io
import json
import logging
from types import SimpleNamespace

from fastapi.testclient import TestClient
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import llm_adapter
from app import main as main_module
from app.ai_config import (
    AIConfigurationError,
    KEY_ACTIVE_AI_MODEL,
    get_public_ai_config_status,
    is_approved_model,
    resolve_runtime_ai_config,
    store_encrypted_provider_credential,
)
from app.ai_credentials_crypto import (
    CredentialDecryptionError,
    CredentialEncryptionConfigError,
    CredentialEncryptionUnavailableError,
    decrypt_api_key,
    encrypt_api_key,
    generate_encryption_key,
    is_encryption_key_valid,
    validate_optional_encryption_key,
)
from app.config import Settings, settings as app_settings
from app.database import Base
from app.logging_config import UVICORN_LOGGERS, configure_logging
from app.models import AIProviderCredential, AIUsageLog, AppSetting, PromptVersion
from app.prompts_manager import run_optional_live_prompt_test

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


@pytest.fixture
def ai_config_db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    try:
        yield SessionLocal
    finally:
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture(autouse=True)
def _restore_logging():
    root = logging.getLogger()
    prev_level = root.level
    prev_handlers = list(root.handlers)
    prev_uv = {
        name: (
            logging.getLogger(name).level,
            list(logging.getLogger(name).handlers),
            logging.getLogger(name).propagate,
        )
        for name in UVICORN_LOGGERS
    }
    try:
        yield
    finally:
        root.setLevel(prev_level)
        root.handlers[:] = prev_handlers
        for name, (lvl, handlers, prop) in prev_uv.items():
            uv = logging.getLogger(name)
            uv.setLevel(lvl)
            uv.handlers[:] = handlers
            uv.propagate = prop


# ---------------------------------------------------------------------------
# 1. Credential encryption & decryption unit tests
# ---------------------------------------------------------------------------


def test_encryption_decryption_round_trip():
    enc_key = generate_encryption_key()
    assert is_encryption_key_valid(enc_key) is True

    secret_api_key = "AIzaSy-test-roundtrip-secret-99999"
    ciphertext = encrypt_api_key(secret_api_key, encryption_key=enc_key)
    assert ciphertext != secret_api_key
    assert secret_api_key not in ciphertext
    assert decrypt_api_key(ciphertext, encryption_key=enc_key) == secret_api_key


def test_missing_encryption_key_fails_closed_without_reusing_app_secret_key(monkeypatch):
    monkeypatch.setattr(app_settings, "app_secret_key", "a-very-long-app-secret-key-0123456789")
    monkeypatch.setattr(app_settings, "ai_credentials_encryption_key", "")

    assert is_encryption_key_valid() is False
    with pytest.raises(CredentialEncryptionUnavailableError):
        encrypt_api_key("AIzaSy-secret")
    with pytest.raises(CredentialEncryptionUnavailableError):
        decrypt_api_key("gAAAAABfake")


@pytest.mark.parametrize("bad_key", ["not-base64!!!", "short-key", "replace-me", "   "])
def test_invalid_encryption_key_fails_without_leaking_key(bad_key: str):
    assert is_encryption_key_valid(bad_key) is False
    expected_exc = (
        CredentialEncryptionUnavailableError
        if not bad_key.strip()
        else CredentialEncryptionConfigError
    )
    with pytest.raises(expected_exc) as exc_info:
        encrypt_api_key("AIzaSy-secret", encryption_key=bad_key)
    if bad_key.strip():
        assert bad_key.strip() not in str(exc_info.value)


def test_encryption_key_settings_and_startup_validation(monkeypatch):
    # 1) Missing encryption key -> valid optional state, startup & env fallback work
    monkeypatch.delenv("AI_CREDENTIALS_ENCRYPTION_KEY", raising=False)
    cfg_missing = Settings(_env_file=None, llm_api_key="env-gemini-key-ok")
    assert cfg_missing.ai_credentials_encryption_key == ""
    validate_optional_encryption_key(cfg_missing.ai_credentials_encryption_key)
    resolved_missing = resolve_runtime_ai_config(None, cfg=cfg_missing)
    assert resolved_missing.api_key == "env-gemini-key-ok"
    assert resolved_missing.api_key_source == "environment"

    # 2) Empty / whitespace encryption key -> normalized to "", startup & env fallback work
    for empty_val in ("", "   "):
        monkeypatch.setenv("AI_CREDENTIALS_ENCRYPTION_KEY", empty_val)
        cfg_empty = Settings(_env_file=None, llm_api_key="env-gemini-key-ok")
        assert cfg_empty.ai_credentials_encryption_key == ""
        validate_optional_encryption_key(cfg_empty.ai_credentials_encryption_key)
        resolved_empty = resolve_runtime_ai_config(None, cfg=cfg_empty)
        assert resolved_empty.api_key == "env-gemini-key-ok"
        assert resolved_empty.api_key_source == "environment"

    # 3) Valid Fernet key -> accepted by Settings and FastAPI lifespan
    valid_fernet = generate_encryption_key()
    monkeypatch.setenv("AI_CREDENTIALS_ENCRYPTION_KEY", f"  {valid_fernet}  ")
    cfg_valid = Settings(_env_file=None)
    assert cfg_valid.ai_credentials_encryption_key == valid_fernet
    validate_optional_encryption_key(cfg_valid.ai_credentials_encryption_key)

    monkeypatch.setattr(app_settings, "ai_credentials_encryption_key", valid_fernet)
    with TestClient(main_module.app) as client:
        assert client.get("/health").status_code == 200

    # 4) Malformed non-empty key -> fails Settings validation, lifespan startup,
    #    and runtime resolution (no silent fallback to env LLM_API_KEY, no secret leak)
    malformed_secret = "MALFORMED-SECRET-ENCRYPTION-KEY-99999"
    monkeypatch.setenv("AI_CREDENTIALS_ENCRYPTION_KEY", malformed_secret)
    with pytest.raises((ValidationError, ValueError), match="AI_CREDENTIALS_ENCRYPTION_KEY") as exc_cfg:
        Settings(_env_file=None)
    assert malformed_secret not in str(exc_cfg.value)

    monkeypatch.setattr(app_settings, "ai_credentials_encryption_key", malformed_secret)
    with pytest.raises(CredentialEncryptionConfigError) as exc_lifespan:
        with TestClient(main_module.app):
            pass
    assert malformed_secret not in str(exc_lifespan.value)

    stream = io.StringIO()
    configure_logging(
        Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json", ai_credentials_encryption_key=""),
        stream=stream,
    )
    bad_runtime_cfg = SimpleNamespace(
        llm_provider="google",
        llm_model="gemini-3.1-flash-lite",
        llm_api_key="env-gemini-key-must-not-be-used",
        ai_credentials_encryption_key=malformed_secret,
    )
    with pytest.raises(AIConfigurationError) as exc_runtime:
        resolve_runtime_ai_config(None, cfg=bad_runtime_cfg)  # type: ignore[arg-type]
    assert malformed_secret not in str(exc_runtime.value)
    log_output = stream.getvalue()
    assert malformed_secret not in log_output
    assert "env-gemini-key-must-not-be-used" not in log_output
    entries = [json.loads(line) for line in log_output.splitlines() if line.strip()]
    assert any(e.get("event") == "ai_credential_encryption_key_invalid" for e in entries)


def test_corrupted_ciphertext_or_wrong_key_raises_safe_decryption_error():
    key_1 = generate_encryption_key()
    key_2 = generate_encryption_key()
    secret_api_key = "AIzaSy-super-secret-value"
    ciphertext = encrypt_api_key(secret_api_key, encryption_key=key_1)

    # Wrong key
    with pytest.raises(CredentialDecryptionError) as wrong_key_exc:
        decrypt_api_key(ciphertext, encryption_key=key_2)
    assert secret_api_key not in str(wrong_key_exc.value)
    assert ciphertext not in str(wrong_key_exc.value)

    # Corrupted ciphertext
    corrupted = ciphertext[:-6] + "AAAAAA"
    with pytest.raises(CredentialDecryptionError) as corrupt_exc:
        decrypt_api_key(corrupted, encryption_key=key_1)
    assert corrupted not in str(corrupt_exc.value)


# ---------------------------------------------------------------------------
# 2. Runtime credential & model resolution
# ---------------------------------------------------------------------------


def test_db_credential_takes_precedence_and_env_fallback_works(ai_config_db):
    enc_key = generate_encryption_key()
    cfg = Settings(
        _env_file=None,
        llm_provider="google",
        llm_model="gemini-3.1-flash-lite",
        llm_api_key="env-fallback-key-111",
        ai_credentials_encryption_key=enc_key,
    )

    with ai_config_db() as db:
        # Without DB row -> environment fallback
        env_resolved = resolve_runtime_ai_config(db, cfg=cfg)
        assert env_resolved.api_key == "env-fallback-key-111"
        assert env_resolved.api_key_source == "environment"
        assert env_resolved.model == "gemini-3.1-flash-lite"
        assert env_resolved.model_source == "environment"

        # Store encrypted DB credential -> takes precedence immediately (no caching)
        row = store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key="db-active-secret-key-222",
            updated_by=None,
            cfg=cfg,
        )
        db.commit()
        assert "db-active-secret-key-222" not in row.encrypted_api_key

        db_resolved = resolve_runtime_ai_config(db, cfg=cfg)
        assert db_resolved.api_key == "db-active-secret-key-222"
        assert db_resolved.api_key_source == "database"
        # repr() must never expose api_key
        assert "db-active-secret-key-222" not in repr(db_resolved)

        # Updating DB credential is reflected immediately without process restart
        store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key="db-rotated-secret-key-333",
            updated_by=None,
            cfg=cfg,
        )
        db.commit()
        rotated_resolved = resolve_runtime_ai_config(db, cfg=cfg)
        assert rotated_resolved.api_key == "db-rotated-secret-key-333"
        assert rotated_resolved.api_key_source == "database"


def test_store_credential_refuses_plaintext_when_encryption_key_missing(ai_config_db):
    cfg = Settings(_env_file=None, ai_credentials_encryption_key="")
    with ai_config_db() as db:
        with pytest.raises(CredentialEncryptionUnavailableError):
            store_encrypted_provider_credential(
                db,
                provider="google",
                plaintext_api_key="AIzaSy-never-store-plaintext",
                updated_by=None,
                cfg=cfg,
            )
        assert list(db.scalars(select(AIProviderCredential)).all()) == []


def test_corrupted_db_credential_never_used_and_falls_back_safely_without_leaking_secrets(
    ai_config_db,
):
    enc_key = generate_encryption_key()
    stream = io.StringIO()
    configure_logging(
        Settings(_env_file=None, app_env="production", log_level="INFO", log_format="json"),
        stream=stream,
    )

    with ai_config_db() as db:
        db.add(
            AIProviderCredential(
                provider="google",
                encrypted_api_key="CORRUPTED_CIPHERTEXT_SECRET_PAYLOAD_999",
                key_version="v1",
            )
        )
        db.commit()

        # With env key present -> safely falls back to environment
        cfg_with_env = Settings(
            _env_file=None,
            llm_api_key="env-safe-key-777",
            ai_credentials_encryption_key=enc_key,
        )
        res_with_env = resolve_runtime_ai_config(db, cfg=cfg_with_env)
        assert res_with_env.api_key == "env-safe-key-777"
        assert res_with_env.api_key_source == "environment"

        # Without env key -> resolves to empty ("none"), never returns corrupted ciphertext
        cfg_no_env = Settings(
            _env_file=None,
            llm_api_key="",
            ai_credentials_encryption_key=enc_key,
        )
        res_no_env = resolve_runtime_ai_config(db, cfg=cfg_no_env)
        assert res_no_env.api_key == ""
        assert res_no_env.api_key_source == "none"

        # When encryption key is missing -> falls back to env safely
        cfg_no_enc_key = Settings(
            _env_file=None,
            llm_api_key="env-safe-key-777",
            ai_credentials_encryption_key="",
        )
        res_no_enc = resolve_runtime_ai_config(db, cfg=cfg_no_enc_key)
        assert res_no_enc.api_key == "env-safe-key-777"
        assert res_no_enc.api_key_source == "environment"

    output = stream.getvalue()
    assert "CORRUPTED_CIPHERTEXT_SECRET_PAYLOAD_999" not in output
    assert "env-safe-key-777" not in output
    entries = [json.loads(line) for line in output.splitlines() if line.strip()]
    events = {e.get("event") for e in entries}
    assert "ai_credential_decryption_failed" in events
    assert "ai_credential_encryption_key_missing" in events


def test_approved_model_override_and_unapproved_model_fallback(ai_config_db):
    assert is_approved_model("google", "gemini-2.5-flash") is True
    assert is_approved_model("google", "evil-unapproved-model-v99") is False

    cfg = Settings(_env_file=None, llm_provider="google", llm_model="gemini-3.1-flash-lite")

    with ai_config_db() as db:
        # Approved DB model override
        db.add(AppSetting(key=KEY_ACTIVE_AI_MODEL, value="gemini-2.5-flash"))
        db.commit()
        resolved = resolve_runtime_ai_config(db, cfg=cfg)
        assert resolved.model == "gemini-2.5-flash"
        assert resolved.model_source == "database"

        # Unapproved DB model -> falls back safely to env model
        db.get(AppSetting, KEY_ACTIVE_AI_MODEL).value = "unapproved/custom-model"
        db.commit()
        fallback = resolve_runtime_ai_config(db, cfg=cfg)
        assert fallback.model == "gemini-3.1-flash-lite"
        assert fallback.model_source == "environment"


def test_unsupported_provider_and_public_status_never_exposes_key(ai_config_db):
    bad_provider_cfg = Settings(_env_file=None, llm_provider="unsupported_provider")
    with pytest.raises(AIConfigurationError, match="Unsupported LLM_PROVIDER"):
        resolve_runtime_ai_config(cfg=bad_provider_cfg)

    enc_key = generate_encryption_key()
    cfg = Settings(
        _env_file=None,
        llm_provider="google",
        llm_api_key="env-secret-should-not-leak",
        ai_credentials_encryption_key=enc_key,
    )
    with ai_config_db() as db:
        store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key="db-secret-should-not-leak",
            updated_by=None,
            cfg=cfg,
        )
        db.commit()
        status = get_public_ai_config_status(db, cfg=cfg)
        assert status.api_key_configured is True
        assert status.api_key_source == "database"
        assert status.encryption_configured is True
        serialized = repr(status)
        assert "db-secret-should-not-leak" not in serialized
        assert "env-secret-should-not-leak" not in serialized
        assert not hasattr(status, "api_key")


# ---------------------------------------------------------------------------
# 3. End-to-end integration with llm_adapter & prompts_manager (mocked Gemini)
# ---------------------------------------------------------------------------


def test_llm_adapter_and_prompt_live_test_use_runtime_db_credential_and_model(
    ai_config_db, monkeypatch
):
    enc_key = generate_encryption_key()
    captured_calls: list[dict] = []

    class FakeClient:
        def __init__(self, **kwargs):
            self._api_key = kwargs.get("api_key")
            self.interactions = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def create(self, **kwargs):
            captured_calls.append({"api_key": self._api_key, "model": kwargs.get("model")})
            schema_props = kwargs.get("response_format", {}).get("schema", {}).get("properties", {})
            if "visual_summary" in schema_props:
                out = '{"content":"Nice layout!","visual_summary":"Homepage mockup."}'
            elif "business_type" in schema_props:
                out = "{}"
            else:
                out = '{"content":"Tell me about your goals."}'
            return SimpleNamespace(output_text=out)

    monkeypatch.setattr(llm_adapter.settings, "llm_provider", "google")
    monkeypatch.setattr(llm_adapter.settings, "llm_model", "gemini-3.1-flash-lite")
    monkeypatch.setattr(llm_adapter.settings, "llm_api_key", "")
    monkeypatch.setattr(llm_adapter.settings, "ai_credentials_encryption_key", enc_key)
    monkeypatch.setattr(llm_adapter.settings, "ai_spending_protection_enabled", False)
    monkeypatch.setattr(llm_adapter.genai, "Client", FakeClient)

    with ai_config_db() as db:
        store_encrypted_provider_credential(
            db,
            provider="google",
            plaintext_api_key="db-runtime-key-555",
            updated_by=None,
        )
        db.add(AppSetting(key=KEY_ACTIVE_AI_MODEL, value="gemini-2.5-flash"))
        db.commit()

        tracker = llm_adapter.ProviderUsageTracker(
            db=db,
            conversation_id=None,
            visitor_session_id=None,
            remaining_calls=10,
        )

        # 1) Normal reply
        reply = llm_adapter.generate_reply([("user", "Hi")], usage_tracker=tracker)
        assert reply == "Tell me about your goals."

        # 2) Image reply
        img_reply, summary = llm_adapter.generate_reply_with_image(
            [("user", "Check this")],
            image=llm_adapter.ImageInput(data=VALID_PNG_BYTES, mime_type="image/png"),
            usage_tracker=tracker,
        )
        assert img_reply == "Nice layout!"
        assert summary == "Homepage mockup."

        # 3) Profile fact extraction
        llm_adapter.extract_profile_facts([("user", "We run a bakery")], usage_tracker=tracker)

        # 4) Optional live prompt test (succeeds even though env LLM_API_KEY is empty!)
        pv = PromptVersion(
            id="pv-test-1",
            style_key="human",
            version=1,
            title="Test",
            tone_instruction="Be concise.",
            language_auto="Match language.",
            language_en="English.",
            language_bn="Bangla.",
        )
        live_res = run_optional_live_prompt_test(db, pv)
        assert live_res["passed"] is True

        assert len(captured_calls) == 4
        assert all(c["api_key"] == "db-runtime-key-555" for c in captured_calls)
        assert all(c["model"] == "gemini-2.5-flash" for c in captured_calls)

        # AIUsageLog recorded the actual runtime-resolved model
        usage_models = list(db.scalars(select(AIUsageLog.model)).all())
        assert usage_models == ["gemini-2.5-flash"] * 4

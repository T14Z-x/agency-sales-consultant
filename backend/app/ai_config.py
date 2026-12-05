"""Runtime AI provider configuration resolver (Phase 4.1).

Resolves active provider, approved model, and Gemini API key per request from
PostgreSQL (with safe fallback to environment settings) without process-level
mutable caching so multiple Uvicorn workers stay consistent.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import hashlib
import hmac
import logging
import re
from typing import Literal

from google import genai
from google.genai import errors as genai_errors, types as genai_types
from google.genai._gaos.lib import compat_errors as genai_compat_errors
import httpx2
from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.ai_credentials_crypto import (
    CredentialDecryptionError,
    CredentialEncryptionConfigError,
    CredentialEncryptionUnavailableError,
    DEFAULT_ENCRYPTION_KEY_VERSION,
    decrypt_api_key,
    encrypt_api_key,
    is_encryption_key_valid,
    validate_optional_encryption_key,
)
from app.config import Settings, settings as default_settings
from app.models import AIProviderCredential, AppSetting

logger = logging.getLogger(__name__)

SUPPORTED_PROVIDERS: frozenset[str] = frozenset({"google"})
KEY_ACTIVE_AI_MODEL = "ai_active_model"
KEY_PROVIDER_CONFIG_GUARD = "ai_provider_config_guard"

CONNECTION_TEST_TIMEOUT_SECONDS = 10
CONNECTION_VERIFICATION_TTL_SECONDS = 600
API_KEY_MIN_LENGTH = 16
API_KEY_MAX_LENGTH = 256
_PRINTABLE_NO_SPACE_RE = re.compile(r"^[\x21-\x7e]+$")

# Server-defined allowlist of approved models per provider.
# Database values outside this allowlist are never accepted.
APPROVED_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.1-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.5-pro",
)
APPROVED_MODELS_BY_PROVIDER: dict[str, frozenset[str]] = {
    "google": frozenset(APPROVED_GEMINI_MODELS),
}


class AIConfigurationError(RuntimeError):
    """Raised when runtime AI provider configuration is invalid or unsupported."""


@dataclass(frozen=True)
class RuntimeAIConfig:
    """Internal runtime AI execution configuration.

    ``api_key`` is excluded from ``repr`` so accidental stringification cannot
    leak secrets. Callers that do not execute provider requests should use
    ``get_public_ai_config_status()`` instead.
    """

    provider: str
    model: str
    api_key: str = field(repr=False)
    api_key_source: Literal["database", "environment", "none"]
    model_source: Literal["database", "environment"]


ConnectionStatus = Literal[
    "tested_passed",
    "tested_failed",
    "configured_untested",
    "not_configured",
]

ConnectionTestCategory = Literal[
    "ok",
    "invalid_credentials",
    "model_unavailable",
    "rate_limited",
    "timeout",
    "service_unavailable",
    "provider_error",
]


@dataclass(frozen=True)
class AIConfigPublicStatus:
    """Safe, secret-free summary of active AI configuration."""

    provider: str
    model: str
    model_source: Literal["database", "environment"]
    api_key_configured: bool
    api_key_source: Literal["database", "environment", "none"]
    masked_api_key: str | None
    encryption_configured: bool
    connection_status: ConnectionStatus
    approved_models: tuple[str, ...]
    credential_updated_at: datetime | None = None
    credential_last_tested_at: datetime | None = None
    credential_last_test_status: str | None = None


@dataclass(frozen=True)
class ConnectionTestResult:
    """Sanitized result of a real, bounded Gemini API connectivity test."""

    ok: bool
    status: Literal["passed", "failed"]
    category: ConnectionTestCategory
    message: str
    provider: str
    model: str
    tested_at: datetime


def mask_api_key(api_key: str | None) -> str | None:
    """Return a non-recoverable masked hint of an API key (never the full secret)."""
    cleaned = (api_key or "").strip()
    if not cleaned:
        return None
    if len(cleaned) < 16:
        return "••••••••"
    return f"{cleaned[:4]}••••{cleaned[-4:]}"


def validate_candidate_api_key(api_key: object) -> str:
    """Validate candidate API key length and printable ASCII format without echoing it."""
    if not isinstance(api_key, str):
        raise ValueError("API key must be a non-empty string.")
    cleaned = api_key.strip()
    if len(cleaned) < API_KEY_MIN_LENGTH or len(cleaned) > API_KEY_MAX_LENGTH:
        raise ValueError(
            f"API key must be between {API_KEY_MIN_LENGTH} and {API_KEY_MAX_LENGTH} characters."
        )
    if not _PRINTABLE_NO_SPACE_RE.match(cleaned):
        raise ValueError(
            "API key contains invalid whitespace or non-printable characters."
        )
    return cleaned


def _compute_verification_mac(
    *,
    actor_user_id: str,
    provider: str,
    model: str,
    api_key: str,
    tested_at_ts: int,
    secret_key: str,
) -> str:
    key_digest = hashlib.sha256(api_key.encode("utf-8")).hexdigest()
    payload = f"ai_config_verify:v1:{actor_user_id}:{provider}:{model}:{tested_at_ts}:{key_digest}"
    return hmac.new(
        secret_key.encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def create_connection_verification_token(
    *,
    actor_user_id: str,
    provider: str,
    model: str,
    api_key: str,
    tested_at: datetime,
    cfg: Settings | None = None,
) -> str:
    """Create a short-lived HMAC token binding a passing test to the exact candidate key & model."""
    active = default_settings if cfg is None else cfg
    tested_at_ts = int(tested_at.timestamp())
    mac = _compute_verification_mac(
        actor_user_id=actor_user_id,
        provider=provider,
        model=model,
        api_key=api_key,
        tested_at_ts=tested_at_ts,
        secret_key=active.app_secret_key,
    )
    return f"{tested_at_ts}.{mac}"


def verify_connection_verification_token(
    token: str,
    *,
    actor_user_id: str,
    provider: str,
    model: str,
    api_key: str,
    now: datetime | None = None,
    ttl_seconds: int = CONNECTION_VERIFICATION_TTL_SECONDS,
    cfg: Settings | None = None,
) -> datetime | None:
    """Return ``tested_at`` UTC datetime if ``token`` is valid and matches the exact candidate config."""
    if not isinstance(token, str) or "." not in token:
        return None
    raw_ts, provided_mac = token.strip().split(".", 1)
    if not raw_ts.isdigit() or len(provided_mac) != 64:
        return None
    tested_at_ts = int(raw_ts)
    current = datetime.now(timezone.utc) if now is None else now
    age_seconds = int(current.timestamp()) - tested_at_ts
    if age_seconds < -30 or age_seconds > ttl_seconds:
        return None

    active = default_settings if cfg is None else cfg
    expected_mac = _compute_verification_mac(
        actor_user_id=actor_user_id,
        provider=provider,
        model=model,
        api_key=api_key,
        tested_at_ts=tested_at_ts,
        secret_key=active.app_secret_key,
    )
    if not hmac.compare_digest(provided_mac, expected_mac):
        return None
    return datetime.fromtimestamp(tested_at_ts, tz=timezone.utc)


def acquire_provider_config_lock(db: Session) -> None:
    """Serialize concurrent AI provider credential and model updates inside the caller's transaction."""
    db.execute(
        text(
            "INSERT INTO app_settings (key, value) VALUES (:k, :v) "
            "ON CONFLICT (key) DO NOTHING"
        ),
        {"k": KEY_PROVIDER_CONFIG_GUARD, "v": "active"},
    )
    db.execute(
        select(AppSetting)
        .where(AppSetting.key == KEY_PROVIDER_CONFIG_GUARD)
        .with_for_update()
    ).scalar_one()


def _classify_status_code(status_code: int | None) -> tuple[ConnectionTestCategory, str]:
    if status_code in (400, 401, 403):
        return (
            "invalid_credentials",
            "Google Gemini rejected the API key. Verify the key is valid and enabled for the Gemini API.",
        )
    if status_code == 404:
        return (
            "model_unavailable",
            "The selected Gemini model could not be accessed with this API key.",
        )
    if status_code == 429:
        return (
            "rate_limited",
            "Google Gemini rate-limited the connection test. Wait a moment and try again.",
        )
    if status_code is not None and status_code >= 500:
        return (
            "service_unavailable",
            "Google Gemini is temporarily unavailable. Please try again later.",
        )
    return (
        "provider_error",
        "Google Gemini returned an unexpected error during connection testing.",
    )


def test_gemini_connection(
    *,
    api_key: str,
    model: str,
    provider: str = "google",
    cfg: Settings | None = None,
) -> ConnectionTestResult:
    """Execute a real, minimal, non-destructive Gemini API connectivity test.

    Uses ``client.models.get(model=model)`` with a bounded timeout and single
    attempt so no tokens are generated or billed and invalid credentials,
    timeouts, and outages are cleanly categorized without exposing secrets or
    raw provider response bodies.
    """
    active = default_settings if cfg is None else cfg
    normalized_provider = (provider or "").strip().lower()
    if normalized_provider not in SUPPORTED_PROVIDERS:
        raise AIConfigurationError(
            f"Unsupported LLM_PROVIDER: {normalized_provider or 'empty'}"
        )
    cleaned_model = (model or "").strip()
    if not is_approved_model(normalized_provider, cleaned_model):
        raise AIConfigurationError(
            f"Model '{cleaned_model}' is not in the approved allowlist for provider '{normalized_provider}'."
        )
    cleaned_key = validate_candidate_api_key(api_key)
    tested_at = datetime.now(timezone.utc)
    timeout_seconds = max(1, min(active.llm_timeout_seconds, CONNECTION_TEST_TIMEOUT_SECONDS))

    try:
        with genai.Client(
            api_key=cleaned_key,
            http_options=genai_types.HttpOptions(
                timeout=timeout_seconds * 1000,
                retry_options=genai_types.HttpRetryOptions(attempts=1),
            ),
        ) as client:
            client.models.get(model=cleaned_model)
    except (
        TimeoutError,
        httpx2.TimeoutException,
        genai_compat_errors.APITimeoutError,
    ) as error:
        logger.warning(
            "Gemini connection test timed out (%s).",
            type(error).__name__,
            extra={
                "event": "ai_provider_connection_test_failed",
                "provider": normalized_provider,
                "model": cleaned_model,
                "category": "timeout",
                "error_type": type(error).__name__,
            },
        )
        return ConnectionTestResult(
            ok=False,
            status="failed",
            category="timeout",
            message="Connection test timed out while contacting Google Gemini. Please try again.",
            provider=normalized_provider,
            model=cleaned_model,
            tested_at=tested_at,
        )
    except genai_errors.APIError as error:
        category, safe_message = _classify_status_code(getattr(error, "code", None))
        logger.warning(
            "Gemini connection test failed with provider API error (%s).",
            category,
            extra={
                "event": "ai_provider_connection_test_failed",
                "provider": normalized_provider,
                "model": cleaned_model,
                "category": category,
                "error_type": type(error).__name__,
            },
        )
        return ConnectionTestResult(
            ok=False,
            status="failed",
            category=category,
            message=safe_message,
            provider=normalized_provider,
            model=cleaned_model,
            tested_at=tested_at,
        )
    except genai_compat_errors.APIStatusError as error:
        category, safe_message = _classify_status_code(
            getattr(error, "status_code", None)
        )
        logger.warning(
            "Gemini connection test failed with provider status error (%s).",
            category,
            extra={
                "event": "ai_provider_connection_test_failed",
                "provider": normalized_provider,
                "model": cleaned_model,
                "category": category,
                "error_type": type(error).__name__,
            },
        )
        return ConnectionTestResult(
            ok=False,
            status="failed",
            category=category,
            message=safe_message,
            provider=normalized_provider,
            model=cleaned_model,
            tested_at=tested_at,
        )
    except (
        httpx2.HTTPError,
        genai_compat_errors.APIConnectionError,
        ConnectionError,
    ) as error:
        logger.warning(
            "Gemini connection test could not reach provider (%s).",
            type(error).__name__,
            extra={
                "event": "ai_provider_connection_test_failed",
                "provider": normalized_provider,
                "model": cleaned_model,
                "category": "service_unavailable",
                "error_type": type(error).__name__,
            },
        )
        return ConnectionTestResult(
            ok=False,
            status="failed",
            category="service_unavailable",
            message="Could not reach Google Gemini service. Check network connectivity and try again.",
            provider=normalized_provider,
            model=cleaned_model,
            tested_at=tested_at,
        )
    except Exception as error:
        logger.warning(
            "Gemini connection test failed with unexpected error (%s).",
            type(error).__name__,
            extra={
                "event": "ai_provider_connection_test_failed",
                "provider": normalized_provider,
                "model": cleaned_model,
                "category": "provider_error",
                "error_type": type(error).__name__,
            },
        )
        return ConnectionTestResult(
            ok=False,
            status="failed",
            category="provider_error",
            message="Connection test failed due to an unexpected provider error.",
            provider=normalized_provider,
            model=cleaned_model,
            tested_at=tested_at,
        )

    return ConnectionTestResult(
        ok=True,
        status="passed",
        category="ok",
        message=f"Successfully connected to Google Gemini ({cleaned_model}).",
        provider=normalized_provider,
        model=cleaned_model,
        tested_at=tested_at,
    )


def is_approved_model(provider: str, model: str | None) -> bool:
    """Return True only if ``model`` is in the server-defined allowlist for ``provider``."""
    if not isinstance(model, str):
        return False
    normalized_provider = (provider or "").strip().lower()
    allowed = APPROVED_MODELS_BY_PROVIDER.get(normalized_provider)
    if not allowed:
        return False
    return model.strip() in allowed


def _resolve_provider(active: Settings) -> str:
    provider = (active.llm_provider or "").strip().lower()
    if provider not in SUPPORTED_PROVIDERS:
        raise AIConfigurationError(f"Unsupported LLM_PROVIDER: {provider or 'empty'}")
    return provider


def _resolve_api_key(
    db: Session | None,
    *,
    provider: str,
    active: Settings,
) -> tuple[str, Literal["database", "environment", "none"], AIProviderCredential | None]:
    # Explicitly configured malformed encryption keys must fail clearly rather
    # than silently falling back to environment credentials.
    try:
        validate_optional_encryption_key(active.ai_credentials_encryption_key)
    except CredentialEncryptionConfigError as error:
        logger.error(
            "AI_CREDENTIALS_ENCRYPTION_KEY is malformed; refusing silent fallback (%s).",
            type(error).__name__,
            extra={
                "event": "ai_credential_encryption_key_invalid",
                "provider": provider,
                "error_type": type(error).__name__,
            },
        )
        raise AIConfigurationError(str(error)) from error

    env_key = (active.llm_api_key or "").strip()
    cred_row: AIProviderCredential | None = None

    if db is not None:
        try:
            cred_row = db.get(AIProviderCredential, provider)
        except SQLAlchemyError as error:
            logger.warning(
                "Database error loading AI provider credential (%s); falling back to environment configuration.",
                type(error).__name__,
                extra={
                    "event": "ai_credential_db_read_failed",
                    "provider": provider,
                    "error_type": type(error).__name__,
                },
            )
            cred_row = None

        if cred_row is not None:
            try:
                decrypted = decrypt_api_key(
                    cred_row.encrypted_api_key,
                    encryption_key=active.ai_credentials_encryption_key,
                )
                return decrypted, "database", cred_row
            except CredentialEncryptionUnavailableError as error:
                logger.warning(
                    "Stored AI credential cannot be decrypted because AI_CREDENTIALS_ENCRYPTION_KEY is not configured; falling back to environment configuration.",
                    extra={
                        "event": "ai_credential_encryption_key_missing",
                        "provider": provider,
                        "error_type": type(error).__name__,
                    },
                )
            except CredentialEncryptionConfigError as error:
                logger.error(
                    "Stored AI credential cannot be decrypted because AI_CREDENTIALS_ENCRYPTION_KEY is invalid (%s).",
                    type(error).__name__,
                    extra={
                        "event": "ai_credential_encryption_key_invalid",
                        "provider": provider,
                        "error_type": type(error).__name__,
                    },
                )
                raise AIConfigurationError(str(error)) from error
            except CredentialDecryptionError as error:
                logger.warning(
                    "Stored AI credential failed decryption (%s); refusing corrupted credential and falling back to environment configuration.",
                    type(error).__name__,
                    extra={
                        "event": "ai_credential_decryption_failed",
                        "provider": provider,
                        "error_type": type(error).__name__,
                    },
                )

    if env_key:
        return env_key, "environment", cred_row
    return "", "none", cred_row


def _resolve_model(
    db: Session | None,
    *,
    provider: str,
    active: Settings,
) -> tuple[str, Literal["database", "environment"]]:
    if db is not None:
        try:
            row = db.get(AppSetting, KEY_ACTIVE_AI_MODEL)
        except SQLAlchemyError as error:
            logger.warning(
                "Database error loading active AI model (%s); falling back to environment model.",
                type(error).__name__,
                extra={
                    "event": "ai_model_db_read_failed",
                    "provider": provider,
                    "error_type": type(error).__name__,
                },
            )
            row = None

        if row is not None and row.value.strip():
            candidate = row.value.strip()
            if is_approved_model(provider, candidate):
                return candidate, "database"
            logger.warning(
                "Database AI model setting is not in the approved allowlist; falling back to environment model.",
                extra={
                    "event": "ai_model_unapproved_fallback",
                    "provider": provider,
                },
            )

    return active.llm_model, "environment"


def resolve_runtime_ai_config(
    db: Session | None = None,
    *,
    cfg: Settings | None = None,
) -> RuntimeAIConfig:
    """Resolve active AI provider, approved model, and API key without process caching."""
    active = default_settings if cfg is None else cfg
    provider = _resolve_provider(active)
    api_key, api_key_source, _ = _resolve_api_key(db, provider=provider, active=active)
    model, model_source = _resolve_model(db, provider=provider, active=active)
    return RuntimeAIConfig(
        provider=provider,
        model=model,
        api_key=api_key,
        api_key_source=api_key_source,
        model_source=model_source,
    )


def get_public_ai_config_status(
    db: Session | None = None,
    *,
    cfg: Settings | None = None,
) -> AIConfigPublicStatus:
    """Return a secret-free status snapshot for callers that must never receive raw keys."""
    active = default_settings if cfg is None else cfg
    provider = _resolve_provider(active)
    api_key, api_key_source, cred_row = _resolve_api_key(
        db, provider=provider, active=active
    )
    model, model_source = _resolve_model(db, provider=provider, active=active)
    api_key_configured = bool(api_key)
    if not api_key_configured:
        connection_status: ConnectionStatus = "not_configured"
    elif api_key_source == "database" and cred_row is not None:
        if cred_row.last_test_status == "passed":
            connection_status = "tested_passed"
        elif cred_row.last_test_status == "failed":
            connection_status = "tested_failed"
        else:
            connection_status = "configured_untested"
    else:
        connection_status = "configured_untested"

    return AIConfigPublicStatus(
        provider=provider,
        model=model,
        model_source=model_source,
        api_key_configured=api_key_configured,
        api_key_source=api_key_source,
        masked_api_key=mask_api_key(api_key) if api_key_configured else None,
        encryption_configured=is_encryption_key_valid(
            active.ai_credentials_encryption_key
        ),
        connection_status=connection_status,
        approved_models=APPROVED_GEMINI_MODELS if provider == "google" else (),
        credential_updated_at=(
            cred_row.updated_at
            if (cred_row is not None and api_key_source == "database")
            else None
        ),
        credential_last_tested_at=(
            cred_row.last_tested_at
            if (cred_row is not None and api_key_source == "database")
            else None
        ),
        credential_last_test_status=(
            cred_row.last_test_status
            if (cred_row is not None and api_key_source == "database")
            else None
        ),
    )


def store_encrypted_provider_credential(
    db: Session,
    *,
    provider: str,
    plaintext_api_key: str,
    updated_by: str | None,
    last_tested_at: datetime | None = None,
    last_test_status: Literal["passed", "failed"] | None = None,
    key_version: str = DEFAULT_ENCRYPTION_KEY_VERSION,
    cfg: Settings | None = None,
) -> AIProviderCredential:
    """Encrypt and stage a provider credential row in ``db`` (caller commits).

    Fails closed if ``AI_CREDENTIALS_ENCRYPTION_KEY`` is missing or invalid;
    never stores plaintext credentials.
    """
    active = default_settings if cfg is None else cfg
    normalized_provider = (provider or "").strip().lower()
    if normalized_provider not in SUPPORTED_PROVIDERS:
        raise AIConfigurationError(
            f"Unsupported LLM_PROVIDER: {normalized_provider or 'empty'}"
        )

    encrypted = encrypt_api_key(
        plaintext_api_key,
        encryption_key=active.ai_credentials_encryption_key,
    )
    now = datetime.now(timezone.utc)
    row = db.get(AIProviderCredential, normalized_provider)
    if row is None:
        row = AIProviderCredential(
            provider=normalized_provider,
            encrypted_api_key=encrypted,
            key_version=key_version,
            last_tested_at=last_tested_at,
            last_test_status=last_test_status,
            updated_by=updated_by,
            updated_at=now,
        )
        db.add(row)
    else:
        row.encrypted_api_key = encrypted
        row.key_version = key_version
        row.last_tested_at = last_tested_at
        row.last_test_status = last_test_status
        row.updated_by = updated_by
        row.updated_at = now
    return row

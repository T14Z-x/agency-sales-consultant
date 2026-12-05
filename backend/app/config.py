import ipaddress
import math
from pathlib import Path
from urllib.parse import urlparse

from cryptography.fernet import Fernet
from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

VALID_LOG_LEVELS = frozenset({"DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"})
VALID_LOG_FORMATS = frozenset({"json", "text"})
VALID_STORAGE_BACKENDS = frozenset({"local"})

DEFAULT_APP_SECRET_KEY = "replace-me"
DEFAULT_DATABASE_URL = "postgresql+psycopg://app:app@localhost:5432/ai_sales"
MIN_PRODUCTION_SECRET_LENGTH = 32
_WEAK_SECRET_VALUES = frozenset(
    {
        "replace-me",
        "change-me",
        "changeme",
        "secret",
        "default",
        "dev",
        "development",
        "test",
        "testing",
        "password",
        "example",
        "placeholder",
        "your-secret-key",
        "insecure",
    }
)
_WEAK_SECRET_PREFIXES = ("replace-me", "change-me", "changeme", "your-", "placeholder")
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1", "0.0.0.0"})


def _is_loopback_or_local_host(hostname: str | None) -> bool:
    if not hostname:
        return True
    normalized = hostname.strip().lower().rstrip(".")
    if normalized in _LOOPBACK_HOSTS or normalized.endswith(".localhost"):
        return True
    try:
        addr = ipaddress.ip_address(normalized)
        return addr.is_loopback or addr.is_unspecified
    except ValueError:
        return False


def _is_weak_secret(secret: str) -> bool:
    stripped = secret.strip()
    if not stripped or len(stripped) < MIN_PRODUCTION_SECRET_LENGTH:
        return True
    lowered = stripped.lower()
    if lowered in _WEAK_SECRET_VALUES:
        return True
    if any(lowered.startswith(prefix) for prefix in _WEAK_SECRET_PREFIXES):
        return True
    if len(set(stripped)) < 8:
        return True
    return False


class Settings(BaseSettings):
    app_name: str = "AI Sales Consultant"
    app_env: str = "development"
    app_secret_key: str = DEFAULT_APP_SECRET_KEY
    database_url: str = DEFAULT_DATABASE_URL
    db_pool_size: int = Field(default=5, ge=1, le=100)
    db_max_overflow: int = Field(default=10, ge=0, le=200)
    db_pool_timeout_seconds: int = Field(default=30, ge=5, le=120)
    db_pool_recycle_seconds: int = Field(default=1800, ge=60, le=86400)
    db_pool_pre_ping: bool = True
    llm_provider: str = "google"
    llm_model: str = "gemini-3.1-flash-lite"
    llm_api_key: str = ""
    ai_credentials_encryption_key: str = ""
    llm_base_url: str = ""
    llm_temperature: float = 0.2
    llm_timeout_seconds: int = Field(default=30, ge=5, le=120)
    llm_prompt_style: str = "human"
    storage_backend: str = "local"
    upload_dir: str = str(Path(__file__).resolve().parents[2] / "uploads")
    max_upload_bytes: int = 5 * 1024 * 1024
    admin_session_ttl_seconds: int = 28800
    visitor_session_ttl_seconds: int = 7 * 24 * 3600
    allowed_origins: str = "http://localhost:3000"
    trusted_proxy_ips: str = ""

    # Rate limiting (M4.2)
    rate_limit_enabled: bool = True
    rl_conv_create_ip_limit: int = 20
    rl_conv_create_window_seconds: int = 600
    rl_message_session_limit: int = 20
    rl_message_ip_limit: int = 40
    rl_message_window_seconds: int = 600
    rl_attachment_session_limit: int = 10
    rl_attachment_ip_limit: int = 20
    rl_attachment_window_seconds: int = 600
    rl_handoff_session_limit: int = 5
    rl_handoff_ip_limit: int = 15
    rl_handoff_window_seconds: int = 600
    rl_session_auth_limit: int = 10
    rl_session_auth_window_seconds: int = 600
    rl_admin_login_ip_limit: int = 10
    rl_admin_login_window_seconds: int = 900
    rl_ai_config_test_limit: int = 10
    rl_ai_config_test_window_seconds: int = 600

    # AI spending & request controls (M4.2)
    ai_spending_protection_enabled: bool = True
    ai_daily_spend_cap_usd: float = 5.0
    ai_monthly_spend_cap_usd: float = 50.0
    ai_per_conversation_cap_usd: float | None = None
    ai_warning_threshold_pct: int = 85
    llm_input_cost_per_1m_tokens: float | None = None
    llm_output_cost_per_1m_tokens: float | None = None
    ai_max_calls_per_session_per_day: int = 40
    ai_max_provider_calls_per_message: int = 4
    ai_max_sales_context_chars: int = 6000
    ai_max_output_tokens_text: int = 400
    ai_max_output_tokens_vision: int = 600
    ai_max_output_tokens_extract: int = 500
    ai_reservation_lease_seconds: int = 120
    message_processing_lease_seconds: int = Field(default=120, ge=30, le=600)

    # Privacy, consent & data retention (M4.3)
    privacy_policy_version: str = "privacy_policy_v1"
    retention_orphan_upload_hours: int = 24
    retention_expired_session_days: int = 30
    retention_inactive_conversation_days: int = 180

    # Observability / structured logging (Phase 3D-1)
    log_level: str = "INFO"
    log_format: str | None = None

    @field_validator("ai_per_conversation_cap_usd", mode="before")
    @classmethod
    def _validate_ai_per_conversation_cap_usd(cls, value: object) -> float | None:
        if value is None:
            return None
        if isinstance(value, bool):
            raise ValueError(
                "AI_PER_CONVERSATION_CAP_USD must be a finite non-negative number or unset."
            )
        if isinstance(value, str):
            cleaned = value.strip()
            if not cleaned:
                return None
            try:
                parsed = float(cleaned)
            except ValueError as error:
                raise ValueError(
                    "AI_PER_CONVERSATION_CAP_USD must be a finite non-negative number or unset."
                ) from error
        elif isinstance(value, (int, float)):
            parsed = float(value)
        else:
            raise ValueError(
                "AI_PER_CONVERSATION_CAP_USD must be a finite non-negative number or unset."
            )
        if not math.isfinite(parsed) or parsed < 0:
            raise ValueError(
                "AI_PER_CONVERSATION_CAP_USD must be a finite non-negative number or unset."
            )
        return parsed

    @field_validator("ai_warning_threshold_pct", mode="before")
    @classmethod
    def _validate_ai_warning_threshold_pct(cls, value: object) -> int:
        if isinstance(value, bool):
            raise ValueError(
                "AI_WARNING_THRESHOLD_PCT must be an integer between 1 and 100."
            )
        if isinstance(value, int):
            parsed = value
        elif isinstance(value, str):
            cleaned = value.strip()
            if not cleaned:
                raise ValueError(
                    "AI_WARNING_THRESHOLD_PCT must be an integer between 1 and 100."
                )
            try:
                parsed = int(cleaned)
            except ValueError as error:
                raise ValueError(
                    "AI_WARNING_THRESHOLD_PCT must be an integer between 1 and 100."
                ) from error
        else:
            raise ValueError(
                "AI_WARNING_THRESHOLD_PCT must be an integer between 1 and 100."
            )
        if parsed < 1 or parsed > 100:
            raise ValueError(
                "AI_WARNING_THRESHOLD_PCT must be an integer between 1 and 100."
            )
        return parsed

    @field_validator("ai_credentials_encryption_key", mode="before")
    @classmethod
    def _validate_ai_credentials_encryption_key(cls, value: object) -> str:
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ValueError(
                "AI_CREDENTIALS_ENCRYPTION_KEY must be a valid 32-byte URL-safe base64 Fernet key."
            )
        cleaned = value.strip()
        if not cleaned:
            return ""
        try:
            Fernet(cleaned.encode("ascii"))
        except (ValueError, TypeError, UnicodeEncodeError) as error:
            raise ValueError(
                "AI_CREDENTIALS_ENCRYPTION_KEY must be a valid 32-byte URL-safe base64 Fernet key."
            ) from error
        return cleaned

    @field_validator("storage_backend", mode="before")
    @classmethod
    def _validate_storage_backend(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("STORAGE_BACKEND must be one of: local.")
        normalized = value.strip().lower()
        if normalized not in VALID_STORAGE_BACKENDS:
            raise ValueError(
                f"Unsupported STORAGE_BACKEND '{normalized}'. Supported backends: local."
            )
        return normalized

    @field_validator("log_level", mode="before")
    @classmethod
    def _validate_log_level(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError(
                "LOG_LEVEL must be one of: DEBUG, INFO, WARNING, ERROR, CRITICAL."
            )
        normalized = value.strip().upper()
        if normalized not in VALID_LOG_LEVELS:
            raise ValueError(
                "LOG_LEVEL must be one of: DEBUG, INFO, WARNING, ERROR, CRITICAL."
            )
        return normalized

    @field_validator("log_format", mode="before")
    @classmethod
    def _validate_log_format(cls, value: object) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise ValueError("LOG_FORMAT must be one of: json, text.")
        normalized = value.strip().lower()
        if not normalized:
            return None
        if normalized not in VALID_LOG_FORMATS:
            raise ValueError("LOG_FORMAT must be one of: json, text.")
        return normalized

    @model_validator(mode="after")
    def _resolve_default_log_format(self) -> "Settings":
        if self.log_format is None:
            is_prod = (self.app_env or "").strip().lower() == "production"
            self.log_format = "json" if is_prod else "text"
        return self

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
        hide_input_in_errors=True,
    )


def validate_production_settings(cfg: Settings | None = None) -> None:
    """Fail fast on insecure defaults when running with APP_ENV=production.

    Never includes secret values or database credentials in exception messages.
    """
    active = settings if cfg is None else cfg
    if (active.app_env or "").strip().lower() != "production":
        return

    errors: list[str] = []

    if _is_weak_secret(active.app_secret_key or ""):
        errors.append(
            "APP_SECRET_KEY must be set to a strong, non-placeholder secret "
            f"(at least {MIN_PRODUCTION_SECRET_LENGTH} characters) in production."
        )

    db_url = (active.database_url or "").strip()
    parsed_db = urlparse(db_url)
    db_scheme = (parsed_db.scheme or "").lower()
    if (
        not db_url
        or db_url == DEFAULT_DATABASE_URL
        or not db_scheme.startswith("postgresql")
        or _is_loopback_or_local_host(parsed_db.hostname)
        or (parsed_db.username == "app" and parsed_db.password == "app")
    ):
        errors.append(
            "DATABASE_URL must be a non-default PostgreSQL connection string "
            "targeting a non-loopback host in production."
        )

    raw_origins = [o.strip() for o in (active.allowed_origins or "").split(",") if o.strip()]
    if not raw_origins:
        errors.append("ALLOWED_ORIGINS must specify at least one HTTPS origin in production.")
    else:
        for origin in raw_origins:
            if origin == "*":
                errors.append("ALLOWED_ORIGINS must not contain wildcard '*' in production.")
                break
            parsed_origin = urlparse(origin)
            if (
                parsed_origin.scheme.lower() != "https"
                or not parsed_origin.netloc
                or parsed_origin.path not in ("", "/")
                or parsed_origin.query
                or parsed_origin.fragment
                or _is_loopback_or_local_host(parsed_origin.hostname)
            ):
                errors.append(
                    "ALLOWED_ORIGINS must contain only valid HTTPS non-localhost origins in production."
                )
                break

    if errors:
        raise ValueError("Invalid production configuration: " + " ".join(errors))


settings = Settings()

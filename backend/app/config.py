from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "AI Sales Consultant"
    app_env: str = "development"
    app_secret_key: str = "replace-me"
    database_url: str = "postgresql+psycopg://app:app@localhost:5432/ai_sales"
    llm_provider: str = "google"
    llm_model: str = "gemini-3.1-flash-lite"
    llm_api_key: str = ""
    llm_base_url: str = ""
    llm_temperature: float = 0.2
    llm_timeout_seconds: int = Field(default=30, ge=5, le=120)
    llm_prompt_style: str = "human"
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

    # AI spending & request controls (M4.2)
    ai_spending_protection_enabled: bool = True
    ai_daily_spend_cap_usd: float = 5.0
    ai_monthly_spend_cap_usd: float = 50.0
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

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


settings = Settings()

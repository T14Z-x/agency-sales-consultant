from pathlib import Path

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
    llm_timeout_seconds: int = 30

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )


settings = Settings()

from functools import lru_cache
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_JWT_SECRET = "dev-secret-change-me"
INSECURE_JWT_SECRETS = {DEFAULT_JWT_SECRET, "change-me-in-production"}
MIN_JWT_SECRET_LENGTH = 32


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Nexus API"
    environment: str = "development"
    env: Literal["dev", "prod"] = "dev"
    database_url: str = "postgresql+psycopg://nexus:nexus@127.0.0.1:5432/nexus"

    jwt_secret: str = DEFAULT_JWT_SECRET
    jwt_algorithm: str = "HS256"
    jwt_expires_minutes: int = 60 * 24 * 7
    auth_mode: str = "jwt"
    supabase_jwt_secret: str = ""

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    llm_mode: str = "auto"  # auto | llm | offline
    proposal_ttl_hours: int = 24

    monitor_enabled: bool = True
    monitor_hour_utc: int = 6

    frontend_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    log_level: str = "INFO"
    ai_rate_limit_per_minute: int = 20

    def ensure_secure(self) -> None:
        """Refuse to run in production with a weak or default JWT secret."""
        if self.env == "prod":
            secret = self.jwt_secret or ""
            if secret in INSECURE_JWT_SECRETS or len(secret) < MIN_JWT_SECRET_LENGTH:
                raise RuntimeError(
                    "Refusing to start with ENV=prod: JWT_SECRET is the default value or shorter than 32 characters. "
                    "Set JWT_SECRET to a long random value of at least 32 characters."
                )

    @model_validator(mode="after")
    def _validate_security(self) -> "Settings":
        try:
            self.ensure_secure()
        except RuntimeError as exc:
            raise ValueError(str(exc)) from exc
        return self

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.frontend_origins.split(",") if o.strip()]

    @property
    def llm_enabled(self) -> bool:
        if self.llm_mode == "offline":
            return False
        return bool(self.gemini_api_key)

    @property
    def is_test(self) -> bool:
        return self.environment == "test"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()

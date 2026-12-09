from functools import lru_cache
import os
from pathlib import Path
from urllib.parse import urlsplit

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL


class Settings(BaseSettings):
    app_env: str = "development"
    secret_key: str = "development-only-change-this-secret-key"
    secret_key_file: str | None = None
    database_url: str = "sqlite:///./medipredict.db"
    database_password_file: str | None = None
    database_user: str = "medipredict"
    database_name: str = "medipredict"
    database_host: str = "localhost"
    database_port: int = 5432
    redis_url: str | None = None
    frontend_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    allowed_hosts: str = "localhost,127.0.0.1,testserver"
    model_path: str = "machine_learning/saved_models/diabetes_pipeline.joblib"
    cookie_secure: bool = False
    access_token_minutes: int = 60
    login_ip_attempt_limit: int = 30
    login_email_attempt_limit: int = 8
    login_window_seconds: int = 300

    model_config = SettingsConfigDict(env_file=Path(__file__).resolve().parents[2] / ".env", extra="ignore")

    @model_validator(mode="after")
    def validate_production_security(self):
        self.app_env = self.app_env.lower()
        if self.app_env not in {"development", "test", "production"}:
            raise ValueError("APP_ENV must be development, test, or production.")
        if os.getenv("VERCEL_ENV") in {"production", "preview"} and self.app_env != "production":
            raise ValueError("Vercel production and preview deployments require APP_ENV=production.")
        if self.secret_key_file:
            self.secret_key = Path(self.secret_key_file).read_text(encoding="utf-8").strip()
        if self.database_password_file:
            password = Path(self.database_password_file).read_text(encoding="utf-8").strip()
            if not password:
                raise ValueError("The database password file cannot be empty.")
            self.database_url = URL.create(
                "postgresql+psycopg",
                username=self.database_user,
                password=password,
                host=self.database_host,
                port=self.database_port,
                database=self.database_name,
            ).render_as_string(hide_password=False)

        if self.database_url.startswith(("postgres://", "postgresql://")):
            self.database_url = "postgresql+psycopg://" + self.database_url.split("://", 1)[1]

        if self.access_token_minutes < 1:
            raise ValueError("ACCESS_TOKEN_MINUTES must be positive.")
        if self.login_ip_attempt_limit < 1 or self.login_email_attempt_limit < 1 or self.login_window_seconds < 1:
            raise ValueError("Login rate-limit values must be positive.")

        if self.app_env == "production":
            if (
                len(self.secret_key) < 32
                or self.secret_key.startswith("development")
                or self.secret_key.startswith("replace-with")
            ):
                raise ValueError("Production requires a unique SECRET_KEY of at least 32 characters.")
            if not self.cookie_secure:
                raise ValueError("Production requires COOKIE_SECURE=true.")
            if not self.database_url.startswith("postgresql"):
                raise ValueError("Production requires PostgreSQL.")
            redis_address = urlsplit(self.redis_url or "")
            if redis_address.scheme not in {"redis", "rediss"} or not redis_address.hostname:
                raise ValueError("Production requires a Redis URL for shared login rate limiting.")
            if self.access_token_minutes > 30:
                raise ValueError("Production access tokens must expire within 30 minutes.")
            origins = self.trusted_origins
            if not origins or any(
                urlsplit(origin).scheme != "https"
                or not urlsplit(origin).hostname
                or urlsplit(origin).path
                for origin in origins
            ):
                raise ValueError("Production frontend origins must use HTTPS.")
            hosts = self.trusted_hosts
            if not hosts or "*" in hosts or any("://" in host or "/" in host for host in hosts):
                raise ValueError("Production requires explicit allowed hosts.")
        return self

    @property
    def trusted_origins(self) -> list[str]:
        return [origin.strip() for origin in self.frontend_origins.split(",") if origin.strip()]

    @property
    def trusted_hosts(self) -> list[str]:
        return [host.strip() for host in self.allowed_hosts.split(",") if host.strip()]

    @property
    def resolved_model_path(self) -> Path:
        path = Path(self.model_path)
        if not path.is_absolute():
            path = Path(__file__).resolve().parents[2] / path
        return path.resolve()


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()

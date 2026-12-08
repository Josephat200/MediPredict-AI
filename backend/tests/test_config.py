import pytest
from sqlalchemy.engine import make_url

from app.config import Settings


def test_production_requires_shared_rate_limiter():
    with pytest.raises(ValueError, match="Redis URL"):
        Settings(
            app_env="production",
            secret_key="a" * 64,
            database_url="postgresql+psycopg://user:password@db/medipredict",
            frontend_origins="https://research.example.org",
            allowed_hosts="research.example.org",
            cookie_secure=True,
            access_token_minutes=20,
        )


def test_production_reads_secrets_from_files_and_builds_database_url(tmp_path):
    app_secret = tmp_path / "app_secret"
    database_password = tmp_path / "database_password"
    app_secret.write_text("s" * 64, encoding="utf-8")
    database_password.write_text("p:ss@word", encoding="utf-8")

    config = Settings(
        app_env="production",
        secret_key_file=str(app_secret),
        database_password_file=str(database_password),
        database_host="db",
        redis_url="redis://redis:6379/0",
        frontend_origins="https://research.example.org",
        allowed_hosts="research.example.org",
        cookie_secure=True,
        access_token_minutes=20,
    )

    assert config.secret_key == "s" * 64
    assert make_url(config.database_url).password == "p:ss@word"
    assert config.database_url.startswith("postgresql+psycopg://")

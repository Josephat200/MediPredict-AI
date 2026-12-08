import pytest
from fastapi import HTTPException
from redis.exceptions import RedisError

from app import rate_limit
from app.config import settings


class FakeRedis:
    def __init__(self, counts=None, error=None):
        self.counts = counts or [1, 1]
        self.error = error
        self.arguments = None

    def eval(self, *arguments):
        self.arguments = arguments
        if self.error:
            raise self.error
        return self.counts


def test_shared_limiter_uses_hashed_ip_and_email_keys(monkeypatch):
    client = FakeRedis(counts=[1, 1])
    monkeypatch.setattr(settings, "redis_url", "redis://redis:6379/0")
    monkeypatch.setattr(rate_limit, "redis_client", lambda: client)

    rate_limit.record_failed_login("192.0.2.50", "person@example.com")

    assert client.arguments[0] == rate_limit._RECORD_FAILURE_SCRIPT
    assert client.arguments[1] == 2
    assert "192.0.2.50" not in repr(client.arguments)
    assert "person@example.com" not in repr(client.arguments)


def test_shared_limiter_rejects_excess_attempts(monkeypatch):
    monkeypatch.setattr(settings, "redis_url", "redis://redis:6379/0")
    monkeypatch.setattr(rate_limit, "redis_client", lambda: FakeRedis(counts=[1, 8]))

    with pytest.raises(HTTPException) as error:
        rate_limit.record_failed_login("192.0.2.50", "person@example.com")

    assert error.value.status_code == 429

def test_shared_limiter_fails_closed_when_redis_is_unavailable(monkeypatch):
    client = FakeRedis(error=RedisError("connection refused"))
    monkeypatch.setattr(settings, "redis_url", "redis://redis:6379/0")
    monkeypatch.setattr(rate_limit, "redis_client", lambda: client)

    with pytest.raises(HTTPException) as error:
        rate_limit.check_login_rate_limit("192.0.2.50")

    assert error.value.status_code == 503


def test_ip_rate_limit_blocks_before_password_check(monkeypatch):
    monkeypatch.setattr(settings, "redis_url", "redis://redis:6379/0")
    monkeypatch.setattr(settings, "login_ip_attempt_limit", 30)
    monkeypatch.setattr(rate_limit, "redis_client", lambda: FakeRedis(counts=[30]))

    with pytest.raises(HTTPException) as error:
        rate_limit.check_login_rate_limit("192.0.2.50")

    assert error.value.status_code == 429

import hashlib
import hmac
import logging
import threading
import time
from functools import lru_cache

from fastapi import HTTPException
from redis import Redis
from redis.exceptions import RedisError

from app.config import settings

logger = logging.getLogger("medipredict")
_memory_attempts: dict[str, tuple[float, int]] = {}
_memory_lock = threading.Lock()

_CHECK_IP_SCRIPT = """
return {tonumber(redis.call('GET', KEYS[1]) or '0')}
"""

_RECORD_FAILURE_SCRIPT = """
local ip_count = redis.call('INCR', KEYS[1])
if ip_count == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local email_count = redis.call('INCR', KEYS[2])
if email_count == 1 then
    redis.call('EXPIRE', KEYS[2], ARGV[1])
end
return {ip_count, email_count}
"""

_CLEAR_EMAIL_SCRIPT = "return redis.call('DEL', KEYS[1])"


@lru_cache
def redis_client() -> Redis:
    if not settings.redis_url:
        raise RuntimeError("REDIS_URL is not configured.")
    return Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=2,
        socket_timeout=2,
        health_check_interval=30,
    )


def check_login_rate_limit(client_ip: str) -> None:
    window = settings.login_window_seconds
    ip_key = _digest(f"ip:{client_ip}")

    if settings.redis_url:
        try:
            counts = redis_client().eval(_CHECK_IP_SCRIPT, 1, f"login:{ip_key}")
        except RedisError as exc:
            logger.error("Shared login rate limiter unavailable (%s).", type(exc).__name__)
            raise HTTPException(status_code=503, detail="Sign-in is temporarily unavailable.") from exc
        ip_count = int(counts[0])
    else:
        ip_count = _read_memory(f"ip:{ip_key}", window)

    if ip_count >= settings.login_ip_attempt_limit:
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again later.")


def record_failed_login(client_ip: str, email: str) -> None:
    window = settings.login_window_seconds
    ip_key = _digest(f"ip:{client_ip}")
    email_key = _digest(f"email:{email.strip().lower()}")
    if settings.redis_url:
        try:
            counts = redis_client().eval(
                _RECORD_FAILURE_SCRIPT,
                2,
                f"login:{ip_key}",
                f"login:{email_key}",
                window,
            )
        except RedisError as exc:
            logger.error("Shared login rate limiter unavailable (%s).", type(exc).__name__)
            raise HTTPException(status_code=503, detail="Sign-in is temporarily unavailable.") from exc
        ip_count, email_count = (int(value) for value in counts)
    else:
        ip_count = _increment_memory(f"ip:{ip_key}", window)
        email_count = _increment_memory(f"email:{email_key}", window)

    if ip_count >= settings.login_ip_attempt_limit or email_count >= settings.login_email_attempt_limit:
        raise HTTPException(status_code=429, detail="Too many sign-in attempts. Try again later.")


def clear_email_login_failures(email: str) -> None:
    email_key = _digest(f"email:{email.strip().lower()}")
    if settings.redis_url:
        try:
            redis_client().eval(_CLEAR_EMAIL_SCRIPT, 1, f"login:{email_key}")
        except RedisError as exc:
            logger.error("Shared login rate limiter unavailable (%s).", type(exc).__name__)
            raise HTTPException(status_code=503, detail="Sign-in is temporarily unavailable.") from exc
    else:
        with _memory_lock:
            _memory_attempts.pop(f"email:{email_key}", None)


def check_rate_limiter_health() -> bool:
    if not settings.redis_url:
        return True
    try:
        return bool(redis_client().ping())
    except RedisError as exc:
        logger.error("Shared login rate limiter health check failed (%s).", type(exc).__name__)
        return False


def _digest(value: str) -> str:
    return hmac.new(settings.secret_key.encode(), value.encode(), hashlib.sha256).hexdigest()


def _increment_memory(key: str, window: int) -> int:
    now = time.monotonic()
    with _memory_lock:
        started, count = _memory_attempts.get(key, (now, 0))
        if now - started >= window:
            started, count = now, 0
        count += 1
        _memory_attempts[key] = (started, count)
        if len(_memory_attempts) > 10_000:
            cutoff = now - window
            for existing_key, (existing_started, _) in list(_memory_attempts.items()):
                if existing_started < cutoff:
                    del _memory_attempts[existing_key]
        return count


def _read_memory(key: str, window: int) -> int:
    now = time.monotonic()
    with _memory_lock:
        started, count = _memory_attempts.get(key, (now, 0))
        if now - started >= window:
            del _memory_attempts[key]
            return 0
        return count

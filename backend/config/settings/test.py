"""Test settings: real PostgreSQL (from `make test-db` or CI), in-memory cache, test-only app."""

from config.env import env

from .base import *

SECRET_KEY = "test-only-key-not-a-secret-0123456789-abcdefghijklmnopqrstuvwxyz"  # noqa: S105
DEBUG = False
ALLOWED_HOSTS = ["testserver", "localhost"]
API_DOCS_ENABLED = True

DATABASES["default"].update(
    {
        "HOST": env("POSTGRES_HOST", "127.0.0.1"),
        "PORT": env("POSTGRES_PORT", "55432"),
        "USER": env("POSTGRES_USER", "medicab"),
        "PASSWORD": env("POSTGRES_PASSWORD", "medicab_test"),
        "CONN_MAX_AGE": 0,
    }
)

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
# D-22: the login throttle is raised in tests; throttle tests lower it explicitly.
LOGIN_THROTTLE_RATE = "1000/min"
# Mails are sent at once so tests read mail.outbox; one test covers the background path.
MAIL_SEND_IN_BACKGROUND = False
# Celery tasks run in the calling thread, without a broker (T-56).
CELERY_TASK_ALWAYS_EAGER = True
CELERY_BROKER_URL = "memory://"

# Dummy model and endpoints used to test the shared machinery (locking, errors, pagination).
INSTALLED_APPS = [*INSTALLED_APPS, "tests_support"]
ROOT_URLCONF = "tests_support.urls"

# T-34: the AI service is always mocked (respx); these values only have to be stable.
AI_SERVICE_URL = "http://ai-service.test"
AI_SERVICE_TOKEN = "test-service-token-0123456789abcdef"  # noqa: S105 - test value
AI_THROTTLE_RATE = "10/min"

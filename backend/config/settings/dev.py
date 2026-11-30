"""Local development settings."""

from django.core.exceptions import ImproperlyConfigured

from config.env import env_bool

from .base import *

if not SECRET_KEY:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY est obligatoire (voir .env.example).")

DEBUG = env_bool("DJANGO_DEBUG", False)
API_DOCS_ENABLED = env_bool("API_DOCS_ENABLED", True)

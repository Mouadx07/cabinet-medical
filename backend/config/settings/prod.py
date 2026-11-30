"""Production / demo settings (ENF-10: debug is always off, whatever the environment says)."""

from django.core.exceptions import ImproperlyConfigured

from config.env import env_bool

from .base import *

if not SECRET_KEY:
    raise ImproperlyConfigured("DJANGO_SECRET_KEY est obligatoire en production.")

DEBUG = False
# Off unless explicitly turned on (e.g. for the demo environment).
API_DOCS_ENABLED = env_bool("API_DOCS_ENABLED", False)

# TLS is terminated by nginx (T-05).
SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

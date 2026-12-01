"""Login throttle (ENF-05, D-22): `LOGIN_THROTTLE_RATE` attempts per client IP.

The counter lives in the default cache (Redis, shared by every gunicorn worker). The client
IP comes from `common.request_context`: `X-Real-IP` is trusted only from nginx.
"""

from typing import Any

from django.conf import settings
from rest_framework.request import Request
from rest_framework.throttling import SimpleRateThrottle

from common.request_context import current_client_ip


class LoginThrottle(SimpleRateThrottle):
    scope = "login"

    def get_rate(self) -> str:
        return str(settings.LOGIN_THROTTLE_RATE)

    def get_cache_key(self, request: Request, view: Any) -> str:
        ident = current_client_ip() or self.get_ident(request)
        return self.cache_format % {"scope": self.scope, "ident": ident}

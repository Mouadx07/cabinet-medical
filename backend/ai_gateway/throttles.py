"""AI call throttle (IA-08): `AI_THROTTLE_RATE` (10/min) calls per user.

The counter lives in the default cache (Redis, shared by every gunicorn worker, like D-22).
DRF checks throttles after permissions, so a refused role never uses up the quota.
"""

from typing import Any

from django.conf import settings
from rest_framework.request import Request
from rest_framework.throttling import SimpleRateThrottle


class AIThrottle(SimpleRateThrottle):
    scope = "ai"

    def get_rate(self) -> str:
        return str(settings.AI_THROTTLE_RATE)

    def get_cache_key(self, request: Request, view: Any) -> str | None:
        user_id = getattr(request.user, "pk", None)
        if user_id is None:
            return None  # unauthenticated: refused before (401), nothing to count
        return self.cache_format % {"scope": self.scope, "ident": user_id}

"""Health check (ENF-22), JSON 404/500 handlers (ENF-10), the API-docs switch and the
Prometheus scrape (ENF-26)."""

import logging
from collections.abc import Callable
from functools import wraps
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.db import connection
from django.http import Http404, HttpRequest, HttpResponse, JsonResponse
from drf_spectacular.utils import extend_schema
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from common import metrics
from common.errors import MESSAGES, error_body
from common.permissions import PublicEndpoint
from common.schemas import HealthSerializer

logger = logging.getLogger("medicab.health")

_CACHE_PROBE_KEY = "health:probe"


def database_ok() -> bool:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except Exception:
        logger.warning("Health check: database unreachable", exc_info=True)
        return False
    return True


def cache_ok() -> bool:
    try:
        cache.set(_CACHE_PROBE_KEY, "1", timeout=5)
        return bool(cache.get(_CACHE_PROBE_KEY) == "1")
    except Exception:
        logger.warning("Health check: cache unreachable", exc_info=True)
        return False


class HealthView(APIView):
    """Liveness for the container health check. Public, reveals no version or detail."""

    authentication_classes = []
    permission_classes = [PublicEndpoint]
    throttle_classes = []

    @extend_schema(
        operation_id="health",
        summary="État du service",
        auth=[],
        responses={200: HealthSerializer, 503: HealthSerializer},
    )
    def get(self, request: Request) -> Response:
        db = database_ok()
        cache_up = cache_ok()
        if not db:
            overall = "error"
        elif not cache_up:
            overall = "degraded"
        else:
            overall = "ok"
        body = {
            "status": overall,
            "database": "ok" if db else "down",
            "cache": "ok" if cache_up else "down",
        }
        return Response(body, status=200 if db else 503)


class MetricsView(APIView):
    """Prometheus scrape (ENF-26, D-66): text exposition, counts and durations only. No login:
    internal only, Prometheus reaches gunicorn on the `metrics` network and nginx answers 404
    to /metrics and /api/metrics. Not in OpenAPI (not part of the API)."""

    authentication_classes = []
    permission_classes = [PublicEndpoint]
    throttle_classes = []

    @extend_schema(exclude=True)
    def get(self, request: Request) -> HttpResponse:
        body, content_type = metrics.metrics_response()
        return HttpResponse(body, content_type=content_type)


def docs_enabled(view: Callable[..., HttpResponse]) -> Callable[..., HttpResponse]:
    """Serve the OpenAPI schema / Swagger UI only when API_DOCS_ENABLED is on."""

    @wraps(view)
    def wrapper(request: HttpRequest, *args: Any, **kwargs: Any) -> HttpResponse:
        if not settings.API_DOCS_ENABLED:
            raise Http404
        return view(request, *args, **kwargs)

    return wrapper


def json_not_found(request: HttpRequest, exception: Exception) -> JsonResponse:
    return JsonResponse(error_body("not_found", MESSAGES["not_found"]), status=404)


def json_server_error(request: HttpRequest) -> JsonResponse:
    return JsonResponse(error_body("server_error", MESSAGES["server_error"]), status=500)

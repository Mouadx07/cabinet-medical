"""Prometheus metrics of the backend (ENF-26, D-66, T-64). Served at `/metrics`, internal only.

- HTTP: `medicab_http_request_duration_seconds` (histogram) and `medicab_http_requests_total`
  {service, method, route, status_class}. `route` is the URL **template** of the resolved view
  (`/api/patients/{pk}`), `unmatched` when nothing resolves: a random URL never creates a
  series, and no id, name or query value ever reaches a label (ENF-23, IA-07).
- AI calls (`ai_gateway.services`): `medicab_ai_calls_total` and
  `medicab_ai_call_duration_seconds` {function, outcome}, end to end (what the doctor waits).
- Scrape-time gauges, computed by the process serving `/metrics`, never stored: the last
  successful backup, the published no-show model (AUC, baseline AUC, training date) and two
  clinic-wide counts (appointments today, patients waiting).

gunicorn runs several workers: when `PROMETHEUS_MULTIPROC_DIR` is set (docker-entrypoint.sh,
a tmpfs emptied at start) the counters and histograms live in files there and the scrape adds
them up over every worker. Without it (tests, Celery, `runserver` on the host) they stay in
this process. Only counters and histograms are recorded this way; the gauges are computed.

Label hygiene: `METRIC_NAMES` and `LABEL_NAMES` are the only names this module exposes, and
label values come from fixed enums or URL templates only.
"""

import functools
import logging
import os
import re
from collections.abc import Callable, Iterator
from typing import Any, Final

from django.http import HttpRequest, HttpResponse
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Histogram,
    disable_created_metrics,
    generate_latest,
)
from prometheus_client.core import GaugeMetricFamily, Metric
from prometheus_client.multiprocess import MultiProcessCollector
from prometheus_client.registry import Collector

logger = logging.getLogger("medicab.metrics")

SERVICE: Final = "backend"
MULTIPROC_ENV: Final = "PROMETHEUS_MULTIPROC_DIR"
UNMATCHED: Final = "unmatched"
OTHER_METHOD: Final = "other"
METHODS: Final = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
# Views whose requests are not recorded: the scrape itself and the container health check.
NOT_RECORDED: Final = frozenset({"metrics", "health"})

# Around ENF-11 (0.3 s) and ENF-12 (0.5 s), so the p95 is precise near both thresholds; up to
# 150 s, the gunicorn timeout (AI drafts).
HTTP_BUCKETS: Final = (
    0.025,
    0.05,
    0.1,
    0.2,
    0.3,
    0.4,
    0.5,
    0.75,
    1.0,
    2.5,
    5.0,
    10.0,
    30.0,
    60.0,
    150.0,
)
# Around IA-06 (20 s), up to the AI service read timeout (130 s).
AI_BUCKETS: Final = (1.0, 2.5, 5.0, 10.0, 15.0, 20.0, 25.0, 30.0, 45.0, 60.0, 90.0, 130.0)

HTTP_LABELS: Final = ("service", "method", "route", "status_class")
AI_LABELS: Final = ("function", "outcome")

METRIC_NAMES: Final = frozenset(
    {
        "medicab_http_request_duration_seconds",
        "medicab_http_requests_total",
        "medicab_ai_calls_total",
        "medicab_ai_call_duration_seconds",
        "medicab_backup_last_success_timestamp_seconds",
        "medicab_noshow_model_auc",
        "medicab_noshow_model_baseline_auc",
        "medicab_noshow_model_trained_timestamp_seconds",
        "medicab_appointments_today",
        "medicab_patients_waiting",
    }
)
# `le` is the histogram bucket bound, added by the client library.
LABEL_NAMES: Final = frozenset({*HTTP_LABELS, *AI_LABELS, "le"})

# No `*_created` series: one fewer series per label set, nothing Prometheus needs here.
disable_created_metrics()
# Our own registry: no process / platform / GC collectors, so the label allow-list is exact.
REGISTRY: Final = CollectorRegistry(auto_describe=True)

HTTP_DURATION: Final = Histogram(
    "medicab_http_request_duration_seconds",
    "Durée des requêtes HTTP, en secondes",
    HTTP_LABELS,
    buckets=HTTP_BUCKETS,
    registry=REGISTRY,
)
HTTP_REQUESTS: Final = Counter(
    "medicab_http_requests",
    "Nombre de requêtes HTTP",
    HTTP_LABELS,
    registry=REGISTRY,
)
AI_CALLS: Final = Counter(
    "medicab_ai_calls",
    "Appels à l’assistant IA, par fonction et résultat",
    AI_LABELS,
    registry=REGISTRY,
)
AI_CALL_DURATION: Final = Histogram(
    "medicab_ai_call_duration_seconds",
    "Durée de bout en bout des appels IA (ce qu’attend le médecin), en secondes",
    AI_LABELS,
    buckets=AI_BUCKETS,
    registry=REGISTRY,
)


# --- HTTP ------------------------------------------------------------------------------------

_CONVERTER = re.compile(r"<(?:\w+:)?(\w+)>")


def _regex_groups(pattern: str) -> str:
    """`(?P<pk>[^/.]+)` → `{pk}`; any other group is dropped. Balanced parentheses."""
    out: list[str] = []
    i = 0
    while i < len(pattern):
        char = pattern[i]
        if char == "\\" and i + 1 < len(pattern):
            out.append(pattern[i + 1])
            i += 2
            continue
        if char != "(":
            out.append(char)
            i += 1
            continue
        depth, j = 1, i + 1
        while j < len(pattern) and depth:
            if pattern[j] == "\\":
                j += 2
                continue
            depth += {"(": 1, ")": -1}.get(pattern[j], 0)
            j += 1
        named = re.match(r"\(\?P<(\w+)>", pattern[i:j])
        if named:
            out.append("{" + named.group(1) + "}")
        # A quantifier right after the group belongs to it.
        while j < len(pattern) and pattern[j] in "+*?":
            j += 1
        i = j
    return "".join(out)


@functools.lru_cache(maxsize=1024)  # one entry per URL pattern of the app (a bounded set)
def route_template(route: str) -> str:
    """The URL template of a resolved route: `^api/patients/(?P<pk>[^/.]+)$` (DRF router) and
    `api/patients/<uuid:patient_id>/export/pdf` (path()) become `/api/patients/{pk}` and
    `/api/patients/{patient_id}/export/pdf`. Built from the URL patterns, never the path."""
    cleaned = route.replace(r"\Z", "").replace("^", "").replace("$", "")
    return "/" + _CONVERTER.sub(r"{\1}", _regex_groups(cleaned)).lstrip("/")


def _route(request: HttpRequest) -> str | None:
    """The route label, or None when the request is not recorded."""
    match = getattr(request, "resolver_match", None)
    if match is None:
        return UNMATCHED
    if match.url_name in NOT_RECORDED:
        return None
    return route_template(match.route)


def observe_request(method: str, route: str, status: int, seconds: float) -> None:
    labels = {
        "service": SERVICE,
        "method": method if method in METHODS else OTHER_METHOD,
        "route": route,
        "status_class": f"{min(max(status // 100, 1), 5)}xx",
    }
    HTTP_DURATION.labels(**labels).observe(seconds)
    HTTP_REQUESTS.labels(**labels).inc()


class MetricsMiddleware:
    """Times every request; first in MIDDLEWARE so the measure covers the whole stack."""

    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:
        self.get_response = get_response

    def __call__(self, request: HttpRequest) -> HttpResponse:
        from time import perf_counter

        started = perf_counter()
        response = self.get_response(request)
        try:
            route = _route(request)
            if route is not None:
                observe_request(
                    request.method or "", route, response.status_code, perf_counter() - started
                )
        except Exception:  # a metric must never break a request
            logger.warning("Metrics: request not recorded", exc_info=True)
        return response


# --- AI calls --------------------------------------------------------------------------------


def observe_ai_call(function: str, outcome: str, seconds: float) -> None:
    """One AI call: `function` ∈ soap_draft | patient_summary | transcription, `outcome` one
    of the `AICallResult` values (fixed enums, ai_gateway.services)."""
    AI_CALLS.labels(function=function, outcome=outcome).inc()
    AI_CALL_DURATION.labels(function=function, outcome=outcome).observe(seconds)


# --- Scrape-time gauges ----------------------------------------------------------------------


def _gauge(name: str, documentation: str, value: float) -> GaugeMetricFamily:
    return GaugeMetricFamily(name, documentation, value=value)


def _backup() -> Iterator[Metric]:
    from dashboards.health import last_backup_at  # same source as the EF-56 page

    backup = last_backup_at()
    yield _gauge(
        "medicab_backup_last_success_timestamp_seconds",
        "Date de la dernière sauvegarde réussie (secondes Unix, 0 si aucune)",
        backup.timestamp() if backup is not None else 0.0,
    )


def _noshow_model() -> Iterator[Metric]:
    from datetime import datetime

    from predictions.services import published_metadata

    metadata = published_metadata()
    if metadata is None:
        return
    auc, baseline = float(metadata["auc"]), float(metadata["baseline_auc"])
    trained = datetime.fromisoformat(str(metadata["trained_at"])).timestamp()
    yield _gauge("medicab_noshow_model_auc", "AUC du modèle de prévision des absences", auc)
    yield _gauge(
        "medicab_noshow_model_baseline_auc", "AUC de la référence (taux d’absence passé)", baseline
    )
    yield _gauge(
        "medicab_noshow_model_trained_timestamp_seconds",
        "Date d’entraînement du modèle publié (secondes Unix)",
        trained,
    )


def _clinic() -> Iterator[Metric]:
    from django.utils import timezone

    from scheduling.models import Appointment, AppointmentStatus
    from scheduling.services import day_bounds

    start, end = day_bounds(timezone.localdate())
    today = Appointment.objects.filter(start__gte=start, start__lt=end)
    yield _gauge(
        "medicab_appointments_today",
        "Rendez-vous du jour, tout le cabinet (hors annulés)",
        today.exclude(status=AppointmentStatus.CANCELLED).count(),
    )
    yield _gauge(
        "medicab_patients_waiting",
        "Patients en salle d’attente (« Arrivé »)",
        today.filter(status=AppointmentStatus.ARRIVED).count(),
    )


class BusinessCollector(Collector):
    """Computed at each scrape; a failing source omits its metrics, never fails the scrape."""

    SOURCES: Final = (_backup, _noshow_model, _clinic)

    def collect(self) -> Iterator[Metric]:
        for source in self.SOURCES:
            try:
                metrics = list(source())
            except Exception:
                logger.warning("Metrics: %s unavailable", source.__name__, exc_info=True)
                continue
            yield from metrics


def render(multiproc_dir: str | None = None) -> bytes:
    """The text exposition of every metric: the workers' files when in multiprocess mode,
    this process's registry otherwise, plus the scrape-time gauges."""
    directory = multiproc_dir or os.environ.get(MULTIPROC_ENV)
    registry = CollectorRegistry(auto_describe=True)
    if directory:
        MultiProcessCollector(registry, path=directory)
        body = generate_latest(registry)
    else:
        body = generate_latest(REGISTRY)
    gauges = CollectorRegistry(auto_describe=True)
    gauges.register(BusinessCollector())
    return body + generate_latest(gauges)


def metrics_response() -> tuple[bytes, str]:
    return render(), CONTENT_TYPE_LATEST


def label_names(exposition: str) -> set[str]:
    """Every label name of a text exposition (tests: the allow-list)."""
    names: set[str] = set()
    for line in exposition.splitlines():
        if line.startswith("#") or "{" not in line:
            continue
        labels = line[line.index("{") + 1 : line.rindex("}")]
        names.update(re.findall(r'(\w+)="', labels))
    return names


def metric_names(exposition: str) -> set[str]:
    """Every metric family name of a text exposition (HELP lines)."""
    return {line.split()[2] for line in exposition.splitlines() if line.startswith("# HELP ")}


__all__: list[Any] = [
    "LABEL_NAMES",
    "METRIC_NAMES",
    "MetricsMiddleware",
    "observe_ai_call",
    "render",
    "route_template",
]

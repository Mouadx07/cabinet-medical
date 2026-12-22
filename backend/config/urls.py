"""Root URLs. Convention: no trailing slash (APPEND_SLASH=False, the coding conventions §5)."""

from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerSplitView

from common.views import HealthView, MetricsView, docs_enabled

urlpatterns = [
    path("api/health", HealthView.as_view(), name="health"),
    # ENF-26 (D-66): scraped by Prometheus on the internal `metrics` network; never relayed by
    # nginx (which only proxies /api and answers 404 to /metrics and /api/metrics).
    path("metrics", MetricsView.as_view(), name="metrics"),
    path("", include("accounts.urls")),
    path("", include("patients.urls")),
    path("", include("audit.urls")),
    path("", include("dashboards.urls")),
    path("", include("settings_app.urls")),
    path("", include("scheduling.urls")),
    path("", include("records.urls")),
    path("", include("documents.urls")),
    path("", include("consultations.urls")),
    path("", include("prescriptions.urls")),
    path("", include("billing.urls")),
    path("", include("predictions.urls")),
    path("api/schema", docs_enabled(SpectacularAPIView.as_view()), name="schema"),
    path(
        "api/docs",
        docs_enabled(SpectacularSwaggerSplitView.as_view(url_name="schema")),
        name="docs",
    ),
]

handler404 = "common.views.json_not_found"
handler500 = "common.views.json_server_error"

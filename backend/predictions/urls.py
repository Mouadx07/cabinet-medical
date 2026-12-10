"""No-show forecast routes (no trailing slash, the coding conventions §5)."""

from django.urls import path

from predictions.views import NoShowForecastView, NoShowSummaryView

urlpatterns = [
    path("api/predictions/noshow", NoShowForecastView.as_view(), name="predictions-noshow"),
    path(
        "api/predictions/noshow/summary",
        NoShowSummaryView.as_view(),
        name="predictions-noshow-summary",
    ),
]

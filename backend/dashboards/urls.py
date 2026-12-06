"""Launcher, systray, command palette and dashboards routes (no trailing slash, the coding conventions §5)."""

from django.urls import path

from dashboards.views import (
    ActivityDashboardView,
    ActivityExportView,
    HomeView,
    NotificationsView,
    SearchView,
    SystemHealthView,
)

urlpatterns = [
    path("api/home", HomeView.as_view(), name="home"),
    path("api/notifications", NotificationsView.as_view(), name="notifications"),
    path("api/search", SearchView.as_view(), name="search"),
    path("api/dashboards/activity", ActivityDashboardView.as_view(), name="dashboards-activity"),
    path(
        "api/dashboards/activity/export",
        ActivityExportView.as_view(),
        name="dashboards-activity-export",
    ),
    path(
        "api/dashboards/system-health", SystemHealthView.as_view(), name="dashboards-system-health"
    ),
]

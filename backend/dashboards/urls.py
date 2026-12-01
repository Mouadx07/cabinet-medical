"""Launcher and systray routes (no trailing slash, CLAUDE.md §5)."""

from django.urls import path

from dashboards.views import HomeView, NotificationsView

urlpatterns = [
    path("api/home", HomeView.as_view(), name="home"),
    path("api/notifications", NotificationsView.as_view(), name="notifications"),
]

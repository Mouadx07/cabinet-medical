"""Account and authentication routes (no trailing slash, the coding conventions §5)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from accounts import auth_views
from accounts.views import UserViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/users", UserViewSet, basename="user")

urlpatterns = [
    path("api/auth/login", auth_views.LoginView.as_view(), name="auth-login"),
    path("api/auth/refresh", auth_views.RefreshView.as_view(), name="auth-refresh"),
    path("api/auth/logout", auth_views.LogoutView.as_view(), name="auth-logout"),
    path("api/auth/me", auth_views.MeView.as_view(), name="auth-me"),
    path(
        "api/auth/me/preferences",
        auth_views.PreferencesView.as_view(),
        name="auth-me-preferences",
    ),
    path(
        "api/auth/change-password",
        auth_views.ChangePasswordView.as_view(),
        name="auth-change-password",
    ),
    path(
        "api/auth/password-reset",
        auth_views.PasswordResetRequestView.as_view(),
        name="auth-password-reset",
    ),
    path(
        "api/auth/password-reset/confirm",
        auth_views.PasswordResetConfirmView.as_view(),
        name="auth-password-reset-confirm",
    ),
    *router.urls,
]

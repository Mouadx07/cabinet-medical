"""Root URLconf for tests: the real API plus test-only endpoints under /api/_test."""

from django.urls import include, path
from rest_framework.routers import SimpleRouter

from config.urls import handler404, handler500
from tests_support.views import CrashView, GadgetViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/_test/gadgets", GadgetViewSet, basename="gadget")

urlpatterns = [
    path("api/_test/crash", CrashView.as_view(), name="crash"),
    *router.urls,
    path("", include("config.urls")),
]

__all__ = ["handler404", "handler500", "urlpatterns"]

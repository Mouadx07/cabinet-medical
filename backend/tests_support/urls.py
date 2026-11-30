"""Root URLconf for tests: the real API plus test-only endpoints under /api/_test."""

from django.urls import include, path
from rest_framework.routers import SimpleRouter

from audit.views import chatter_route
from config.urls import handler404, handler500
from tests_support.views import (
    AccountsProbeView,
    AgendaMemoViewSet,
    AuditProbeView,
    CrashView,
    DraftMemoViewSet,
    GadgetViewSet,
    UnmappedView,
)

router = SimpleRouter(trailing_slash=False)
router.register("api/_test/gadgets", GadgetViewSet, basename="gadget")
router.register("api/_test/draft-memos", DraftMemoViewSet, basename="draft-memo")
router.register("api/_test/agenda-memos", AgendaMemoViewSet, basename="agenda-memo")

urlpatterns = [
    path("api/_test/crash", CrashView.as_view(), name="crash"),
    path("api/_test/accounts-probe", AccountsProbeView.as_view(), name="accounts-probe"),
    path("api/_test/audit-probe", AuditProbeView.as_view(), name="audit-probe"),
    path("api/_test/unmapped", UnmappedView.as_view(), name="unmapped"),
    *router.urls,
    # T-11: test chatter targets, with the patient actions (D-12).
    chatter_route("person", "tests_support.person", view="patients.view", note="patients.manage"),
    chatter_route("memo", "tests_support.memo", view="patients.view", note="patients.manage"),
    path("", include("config.urls")),
]

__all__ = ["handler404", "handler500", "urlpatterns"]

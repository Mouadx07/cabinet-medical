"""Consultation routes (no trailing slash, the coding conventions §5)."""

from rest_framework.routers import SimpleRouter

from consultations.views import ConsultationViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/consultations", ConsultationViewSet, basename="consultation")

urlpatterns = router.urls

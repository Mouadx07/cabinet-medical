"""Prescription routes (no trailing slash, the coding conventions §5)."""

from rest_framework.routers import SimpleRouter

from prescriptions.views import MedicationViewSet, PrescriptionTemplateViewSet, PrescriptionViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/prescriptions", PrescriptionViewSet, basename="prescription")
router.register("api/medications", MedicationViewSet, basename="medication")
router.register(
    "api/prescription-templates", PrescriptionTemplateViewSet, basename="prescription-template"
)

urlpatterns = router.urls

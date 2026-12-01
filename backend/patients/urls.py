"""Patient routes (no trailing slash, the coding conventions §5)."""

from rest_framework.routers import SimpleRouter

from audit.views import chatter_route
from patients.views import PatientViewSet

router = SimpleRouter(trailing_slash=False)
router.register("api/patients", PatientViewSet, basename="patient")

urlpatterns = [
    *router.urls,
    # D-12: tracked changes and administrative notes of a patient file.
    chatter_route("patient", "patients.patient", view="patients.view", note="patients.manage"),
]

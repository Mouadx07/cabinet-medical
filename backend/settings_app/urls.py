"""Clinic settings routes (no trailing slash, the coding conventions §5)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from settings_app import views

router = SimpleRouter(trailing_slash=False)
router.register("api/settings/closures", views.ClosureViewSet, basename="closure")
router.register(
    "api/settings/appointment-types", views.AppointmentTypeViewSet, basename="appointment-type"
)
router.register("api/settings/acts", views.ActViewSet, basename="act")
router.register(
    "api/settings/reimbursement-rules",
    views.ReimbursementRuleViewSet,
    basename="reimbursement-rule",
)
router.register("api/settings/doctors", views.DoctorViewSet, basename="doctor")

urlpatterns = [
    path("api/settings/clinic", views.ClinicSettingsView.as_view(), name="settings-clinic"),
    path(
        "api/settings/opening-hours",
        views.OpeningHoursView.as_view(),
        name="settings-opening-hours",
    ),
    *router.urls,
]

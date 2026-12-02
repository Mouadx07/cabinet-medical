"""Agenda routes (no trailing slash, the coding conventions §5)."""

from django.urls import path
from rest_framework.routers import SimpleRouter

from scheduling.views import (
    AgendaAppointmentTypeListView,
    AgendaDoctorListView,
    AppointmentViewSet,
    AvailabilityView,
)

router = SimpleRouter(trailing_slash=False)
router.register("api/appointments", AppointmentViewSet, basename="appointment")

urlpatterns = [
    path("api/agenda/availability", AvailabilityView.as_view(), name="agenda-availability"),
    path("api/agenda/doctors", AgendaDoctorListView.as_view(), name="agenda-doctors"),
    path(
        "api/appointment-types",
        AgendaAppointmentTypeListView.as_view(),
        name="agenda-appointment-types",
    ),
    *router.urls,
]

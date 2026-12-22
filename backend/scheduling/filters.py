"""Appointment list filters (EF-25): doctor, patient, status, period (local days), and the
no-show risk level (EF-74, D-68; `prediction.noshow_view`, checked by the view)."""

from datetime import date
from typing import Any

import django_filters
from django.db.models import QuerySet

from predictions.services import RISK_CHOICES, filter_by_risk
from scheduling.models import Appointment, AppointmentStatus
from scheduling.services import day_bounds


class AppointmentFilter(django_filters.FilterSet):
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    patient = django_filters.UUIDFilter(field_name="patient_id")
    status = django_filters.MultipleChoiceFilter(choices=AppointmentStatus.choices)
    date_from = django_filters.DateFilter(method="filter_date_from", label="À partir du jour")
    date_to = django_filters.DateFilter(method="filter_date_to", label="Jusqu’au jour (inclus)")
    risk = django_filters.ChoiceFilter(
        choices=RISK_CHOICES,
        method="filter_risk",
        label="Niveau de risque d’absence prévu (EF-74), Médecin et Secrétaire",
    )

    class Meta:
        model = Appointment
        # `risk` last: it scores only the rows the other filters keep.
        fields = ["doctor", "patient", "status", "date_from", "date_to", "risk"]

    def filter_date_from(self, queryset: QuerySet[Appointment], name: str, value: date) -> Any:
        return queryset.filter(start__gte=day_bounds(value)[0])

    def filter_date_to(self, queryset: QuerySet[Appointment], name: str, value: date) -> Any:
        return queryset.filter(start__lt=day_bounds(value)[1])

    def filter_risk(self, queryset: QuerySet[Appointment], name: str, value: str) -> Any:
        return filter_by_risk(queryset, value)

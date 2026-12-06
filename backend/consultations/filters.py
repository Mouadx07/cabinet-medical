"""Consultation list filters: patient, doctor, status, appointment (RG-14: at most one), period
(local days) and the patient search (EF-15)."""

from datetime import date
from typing import Any

import django_filters
from django.db.models import QuerySet

from consultations.models import Consultation, ConsultationStatus
from patients.services import filter_by_patient
from scheduling.services import day_bounds


class ConsultationFilter(django_filters.FilterSet):
    patient = django_filters.UUIDFilter(field_name="patient_id")
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    appointment = django_filters.UUIDFilter(field_name="appointment_id")
    status = django_filters.ChoiceFilter(choices=ConsultationStatus.choices)
    date_from = django_filters.DateFilter(method="filter_date_from", label="À partir du jour")
    date_to = django_filters.DateFilter(method="filter_date_to", label="Jusqu’au jour (inclus)")
    search = django_filters.CharFilter(method="filter_search", max_length=100)

    class Meta:
        model = Consultation
        fields = ["patient", "doctor", "status", "appointment", "date_from", "date_to", "search"]

    def filter_date_from(self, queryset: QuerySet[Consultation], name: str, value: date) -> Any:
        return queryset.filter(date__gte=day_bounds(value)[0])

    def filter_date_to(self, queryset: QuerySet[Consultation], name: str, value: date) -> Any:
        return queryset.filter(date__lt=day_bounds(value)[1])

    def filter_search(self, queryset: QuerySet[Consultation], name: str, value: str) -> Any:
        return filter_by_patient(queryset, "patient", value)

"""Prescription list filters (patient, consultation, doctor, status, period, patient search)
and catalog search."""

from datetime import date
from typing import Any

import django_filters
from django.db.models import Q, QuerySet

from patients.services import filter_by_patient
from prescriptions.models import Medication, Prescription, PrescriptionStatus
from scheduling.services import day_bounds


class PrescriptionFilter(django_filters.FilterSet):
    patient = django_filters.UUIDFilter(field_name="consultation__patient_id")
    consultation = django_filters.UUIDFilter(field_name="consultation_id")
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    status = django_filters.ChoiceFilter(choices=PrescriptionStatus.choices)
    date_from = django_filters.DateFilter(method="filter_date_from", label="Créée à partir du jour")
    date_to = django_filters.DateFilter(
        method="filter_date_to", label="Créée jusqu’au jour (inclus)"
    )
    search = django_filters.CharFilter(method="filter_search", max_length=100)

    class Meta:
        model = Prescription
        fields = ["patient", "consultation", "doctor", "status", "date_from", "date_to", "search"]

    def filter_date_from(self, queryset: QuerySet[Prescription], name: str, value: date) -> Any:
        return queryset.filter(created_at__gte=day_bounds(value)[0])

    def filter_date_to(self, queryset: QuerySet[Prescription], name: str, value: date) -> Any:
        return queryset.filter(created_at__lt=day_bounds(value)[1])

    def filter_search(self, queryset: QuerySet[Prescription], name: str, value: str) -> Any:
        return filter_by_patient(queryset, "consultation__patient", value)


class MedicationFilter(django_filters.FilterSet):
    search = django_filters.CharFilter(method="filter_search", max_length=100)

    class Meta:
        model = Medication
        fields = ["search"]

    def filter_search(
        self, queryset: QuerySet[Medication], name: str, value: str
    ) -> QuerySet[Medication]:
        """Accent- and case-insensitive (Postgres `unaccent`): every word must match the DCI,
        the brand name or the class."""
        for word in value.split():
            queryset = queryset.filter(
                Q(dci__unaccent__icontains=word)
                | Q(brand_name__unaccent__icontains=word)
                | Q(therapeutic_class__unaccent__icontains=word)
            )
        return queryset

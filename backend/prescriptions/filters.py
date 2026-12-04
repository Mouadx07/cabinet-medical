"""Prescription list filters (patient, consultation, doctor, status) and catalog search."""

import django_filters
from django.db.models import Q, QuerySet

from prescriptions.models import Medication, Prescription, PrescriptionStatus


class PrescriptionFilter(django_filters.FilterSet):
    patient = django_filters.UUIDFilter(field_name="consultation__patient_id")
    consultation = django_filters.UUIDFilter(field_name="consultation_id")
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    status = django_filters.ChoiceFilter(choices=PrescriptionStatus.choices)

    class Meta:
        model = Prescription
        fields = ["patient", "consultation", "doctor", "status"]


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

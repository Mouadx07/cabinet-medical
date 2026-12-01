"""Patient list filters (EF-14, EF-15, EF-17): search, status, coverage, sort."""

import django_filters
from django.db.models import QuerySet

from patients.models import CoverageOrganism, Patient, PatientStatus
from patients.services import apply_search


class PatientFilter(django_filters.FilterSet):
    search = django_filters.CharFilter(
        method="filter_search",
        max_length=100,
        label="Nom, prénom, téléphone, CIN ou n° de dossier",
    )
    status = django_filters.ChoiceFilter(
        choices=PatientStatus.choices,
        method="filter_status",
        label="Statut (actif par défaut : les fiches archivées sont masquées — EF-17)",
    )
    coverage_organism = django_filters.ChoiceFilter(choices=CoverageOrganism.choices)
    ordering = django_filters.OrderingFilter(
        fields=(
            ("last_name", "last_name"),
            ("first_name", "first_name"),
            ("file_number", "file_number"),
            ("birth_date", "birth_date"),
            ("created_at", "created_at"),
        ),
    )

    class Meta:
        model = Patient
        fields = ["search", "status", "coverage_organism"]

    @property
    def qs(self) -> QuerySet[Patient]:
        queryset: QuerySet[Patient] = super().qs
        if not self.form.cleaned_data.get("status"):
            queryset = queryset.filter(status=PatientStatus.ACTIVE)  # EF-17 default
        if not self.form.cleaned_data.get("ordering"):
            queryset = queryset.order_by("last_name", "first_name", "file_number")
        else:
            queryset = queryset.order_by(*queryset.query.order_by, "file_number", "id")
        return queryset

    def filter_search(
        self, queryset: QuerySet[Patient], name: str, value: str
    ) -> QuerySet[Patient]:
        return apply_search(queryset, value) if value.strip() else queryset

    def filter_status(
        self, queryset: QuerySet[Patient], name: str, value: str
    ) -> QuerySet[Patient]:
        return queryset.filter(status=value)

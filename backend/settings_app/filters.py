"""List filters of the settings API."""

from typing import Any

import django_filters
from django.db.models import Q, QuerySet
from django.utils import timezone

from accounts.models import User
from patients.models import CoverageOrganism
from settings_app.models import Act, AppointmentType, Closure, ClosureKind, ReimbursementRule

STATUS_CHOICES = [("active", "Actif"), ("inactive", "Inactif")]


def _status(queryset: QuerySet[Any], name: str, value: str) -> QuerySet[Any]:
    return queryset.filter(is_active=value == "active")


class ClosureFilter(django_filters.FilterSet):
    kind = django_filters.ChoiceFilter(choices=ClosureKind.choices)
    doctor = django_filters.UUIDFilter(field_name="doctor_id")
    status = django_filters.ChoiceFilter(
        choices=[("active", "Active"), ("cancelled", "Annulée")],
        method="filter_status",
        help_text="Par défaut, toutes les fermetures.",
    )
    upcoming = django_filters.BooleanFilter(
        method="filter_upcoming", help_text="Fermetures qui ne sont pas encore terminées."
    )
    year = django_filters.NumberFilter(method="filter_year")
    search = django_filters.CharFilter(method="filter_search")

    class Meta:
        model = Closure
        fields: list[str] = []

    def filter_status(self, queryset: QuerySet[Closure], name: str, value: str) -> Any:
        return queryset.filter(is_active=value == "active")

    def filter_upcoming(self, queryset: QuerySet[Closure], name: str, value: bool) -> Any:
        today = timezone.localdate()
        return (
            queryset.filter(end_date__gte=today) if value else queryset.filter(end_date__lt=today)
        )

    def filter_year(self, queryset: QuerySet[Closure], name: str, value: Any) -> Any:
        return queryset.filter(start_date__year__lte=value, end_date__year__gte=value)

    def filter_search(self, queryset: QuerySet[Closure], name: str, value: str) -> Any:
        return queryset.filter(reason__unaccent__icontains=value.strip())


class ActFilter(django_filters.FilterSet):
    status = django_filters.ChoiceFilter(choices=STATUS_CHOICES, method=_status)
    search = django_filters.CharFilter(method="filter_search")

    class Meta:
        model = Act
        fields: list[str] = []

    def filter_search(self, queryset: QuerySet[Act], name: str, value: str) -> Any:
        value = value.strip()
        return queryset.filter(Q(code__icontains=value) | Q(label__unaccent__icontains=value))


class AppointmentTypeFilter(django_filters.FilterSet):
    status = django_filters.ChoiceFilter(choices=STATUS_CHOICES, method=_status)
    search = django_filters.CharFilter(field_name="label", lookup_expr="unaccent__icontains")

    class Meta:
        model = AppointmentType
        fields: list[str] = []


class DoctorFilter(django_filters.FilterSet):
    search = django_filters.CharFilter(method="filter_search")

    class Meta:
        model = User
        fields: list[str] = []

    def filter_search(self, queryset: QuerySet[User], name: str, value: str) -> Any:
        value = value.strip()
        return queryset.filter(
            Q(last_name__unaccent__icontains=value)
            | Q(first_name__unaccent__icontains=value)
            | Q(email__icontains=value)
        )


class ReimbursementRuleFilter(django_filters.FilterSet):
    """EF-64: rules by act (code or label), organism, status and « à vérifier » flag."""

    status = django_filters.ChoiceFilter(choices=STATUS_CHOICES, method=_status)
    organism = django_filters.ChoiceFilter(
        choices=[(v, label) for v, label in CoverageOrganism.choices if v != "NONE"]
    )
    act = django_filters.UUIDFilter(field_name="act_id")
    to_verify = django_filters.BooleanFilter(
        help_text="Règles encore marquées « À vérifier auprès de l’ANAM »."
    )
    search = django_filters.CharFilter(method="filter_search")

    class Meta:
        model = ReimbursementRule
        fields: list[str] = []

    def filter_search(self, queryset: QuerySet[ReimbursementRule], name: str, value: str) -> Any:
        value = value.strip()
        return queryset.filter(
            Q(act__code__icontains=value) | Q(act__label__unaccent__icontains=value)
        )

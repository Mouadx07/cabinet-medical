"""Account list filters (EF-11): search by name or e-mail, role and status."""

import django_filters
from django.db.models import Q, QuerySet, Value
from django.db.models.functions import Concat
from django.utils import timezone

from accounts.models import Role, User
from accounts.serializers import UserStatus


class UserFilter(django_filters.FilterSet):
    search = django_filters.CharFilter(
        method="filter_search", max_length=150, label="Nom, prénom ou e-mail"
    )
    # The accounts holding this role, alone or with another one (D-69).
    role = django_filters.ChoiceFilter(choices=Role.choices, method="filter_role")
    status = django_filters.ChoiceFilter(choices=UserStatus.CHOICES, method="filter_status")

    class Meta:
        model = User
        fields = ["search", "role", "status"]

    def filter_role(self, queryset: QuerySet[User], name: str, value: str) -> QuerySet[User]:
        return queryset.filter(roles__contains=[value])

    def filter_search(self, queryset: QuerySet[User], name: str, value: str) -> QuerySet[User]:
        """Case- and accent-insensitive: "elhaddad" finds "El Haddad", "é" finds "e"."""
        term = value.strip()
        if not term:
            return queryset
        return queryset.annotate(
            _full_name=Concat("first_name", Value(" "), "last_name"),
            _reversed_name=Concat("last_name", Value(" "), "first_name"),
        ).filter(
            Q(_full_name__unaccent__icontains=term)
            | Q(_reversed_name__unaccent__icontains=term)
            | Q(email__unaccent__icontains=term)
        )

    def filter_status(self, queryset: QuerySet[User], name: str, value: str) -> QuerySet[User]:
        now = timezone.now()
        if value == UserStatus.INACTIVE:
            return queryset.filter(is_active=False)
        if value == UserStatus.LOCKED:
            return queryset.filter(is_active=True, locked_until__gt=now)
        return queryset.filter(Q(locked_until__isnull=True) | Q(locked_until__lte=now)).filter(
            is_active=True
        )

"""Filters of the audit log (EF-59): user, action, resource, result, period."""

import django_filters

from audit.models import AuditAction, AuditEvent, AuditResult


class AuditEventFilter(django_filters.FilterSet):
    actor = django_filters.UUIDFilter(field_name="actor_id")
    action = django_filters.ChoiceFilter(choices=AuditAction.choices)
    resource_type = django_filters.CharFilter(max_length=64)
    resource_id = django_filters.CharFilter(max_length=64)
    result = django_filters.ChoiceFilter(choices=AuditResult.choices)
    # Calendar days in Africa/Casablanca (the current time zone), both bounds included.
    date_from = django_filters.DateFilter(field_name="created_at", lookup_expr="date__gte")
    date_to = django_filters.DateFilter(field_name="created_at", lookup_expr="date__lte")

    class Meta:
        model = AuditEvent
        fields = ["actor", "action", "resource_type", "resource_id", "result"]

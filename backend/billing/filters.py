"""Invoice list filters: patient, consultation, status, issue period, archived drafts."""

import django_filters
from django.db.models import QuerySet

from billing.models import Invoice, InvoiceStatus


class InvoiceFilter(django_filters.FilterSet):
    patient = django_filters.UUIDFilter(field_name="patient_id")
    consultation = django_filters.UUIDFilter(field_name="consultation_id")
    status = django_filters.MultipleChoiceFilter(choices=InvoiceStatus.choices)
    issued_from = django_filters.DateFilter(field_name="issued_at", lookup_expr="date__gte")
    issued_to = django_filters.DateFilter(field_name="issued_at", lookup_expr="date__lte")
    number = django_filters.CharFilter(field_name="number", lookup_expr="icontains", max_length=14)
    archived = django_filters.BooleanFilter(method="filter_archived")

    class Meta:
        model = Invoice
        fields = ["patient", "consultation", "status", "issued_from", "issued_to", "number"]

    def filter_archived(
        self, queryset: QuerySet[Invoice], name: str, value: bool | None
    ) -> QuerySet[Invoice]:
        return queryset if value is None else queryset.filter(is_archived=value)

    @property
    def qs(self) -> QuerySet[Invoice]:
        queryset = super().qs
        # Archived drafts are hidden unless asked for (RG-27, D-54).
        if self.form.cleaned_data.get("archived") is None:
            queryset = queryset.filter(is_archived=False)
        return queryset

"""What hangs off a patient: smart-button counts (EF-18, §9.3) and the merge (EF-16).

Counts: each entry names the model that a later task creates and the matrix action needed to
see it. A role without that action gets no key at all (RG-30, D-11: consultations and
documents are clinical, so the secretary sees neither count). Until the model exists (its task
has not landed yet) the count is 0.

Merge: `patient_relations()` lists **every** foreign key to `Patient` found in the installed
models, so appointments, consultations, documents, invoices — and the clinical lists of the
medical record — are moved without this module having to know them.
"""

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any

from django.apps import apps
from django.db import models
from django.db.models import OuterRef, QuerySet, Subquery
from django.db.models.fields.reverse_related import ForeignObjectRel
from django.db.models.functions import Now

from common.permissions_matrix import Perm, check_action, permission_for


@dataclass(frozen=True)
class CountedRelation:
    key: str
    model_label: str
    action: str  # matrix action needed to see this count
    field: str = "patient"
    hide_archived: bool = False  # archived rows are hidden from the list the button opens

    def __post_init__(self) -> None:
        check_action(self.action)

    def model(self) -> type[models.Model] | None:
        try:
            return apps.get_model(self.model_label)
        except LookupError:
            return None  # created by a later task


COUNTED_RELATIONS: list[CountedRelation] = [
    CountedRelation("appointments", "scheduling.Appointment", "agenda.view"),  # T-26
    CountedRelation("consultations", "consultations.Consultation", "records.view_clinical"),
    CountedRelation("documents", "documents.Document", "records.view_clinical"),  # T-38
    CountedRelation("invoices", "billing.Invoice", "billing.view", hide_archived=True),  # D-54
]


def counts_for(patient: models.Model, user: object) -> dict[str, int]:
    """Smart-button counts the user may see; the others are absent (RG-30)."""
    counts: dict[str, int] = {}
    for relation in COUNTED_RELATIONS:
        if permission_for(user, relation.action) == Perm.NO:
            continue
        model = relation.model()
        if model is None:
            counts[relation.key] = 0
            continue
        rows = model._base_manager.filter(**{relation.field: patient})
        if relation.hide_archived:
            rows = rows.filter(is_archived=False)
        counts[relation.key] = rows.count()
    return counts


def patient_relations(patient_model: type[models.Model]) -> list[ForeignObjectRel]:
    """Every relation pointing to a patient, except the merge link itself."""
    relations = []
    for rel in patient_model._meta.related_objects:
        if rel.related_model is patient_model:
            continue  # merged_into: the history of earlier merges stays as it is
        if rel.many_to_many:
            raise NotImplementedError(
                f"{rel.related_model._meta.label}: many-to-many links to Patient are not merged"
            )
        relations.append(rel)
    return relations


# --- « Prochain rendez-vous » (EF-18, D-46) ---------------------------------------------------


def _upcoming(patient_ref: Any) -> Any:
    from scheduling.models import Appointment
    from scheduling.services import UPCOMING_STATUSES

    return (
        Appointment.objects.filter(
            patient=patient_ref, start__gte=Now(), status__in=UPCOMING_STATUSES
        )
        .order_by("start")
        .values("start")[:1]
    )


def with_next_appointment(queryset: QuerySet[Any]) -> QuerySet[Any]:
    """Annotate each patient with the start of their next Planifié or Confirmé appointment."""
    return queryset.annotate(next_appointment_at=Subquery(_upcoming(OuterRef("pk"))))


def next_appointment_at(patient: models.Model) -> datetime | None:
    if hasattr(patient, "next_appointment_at"):
        return patient.next_appointment_at
    return _upcoming(patient).values_list("start", flat=True).first()


# --- « Solde dû » (EF-18, EF-50, D-46) ------------------------------------------------------


def with_balance_due(queryset: QuerySet[Any]) -> QuerySet[Any]:
    """Annotate each patient with what is left to pay on their issued invoices."""
    from billing.services import balance_subquery

    return queryset.annotate(balance_due=balance_subquery(OuterRef("pk")))


def balance_due(patient: models.Model) -> Decimal:
    if hasattr(patient, "balance_due"):
        return Decimal(patient.balance_due)
    from billing.services import balance_due as compute

    return compute(patient)  # type: ignore[arg-type]

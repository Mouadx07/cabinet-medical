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

from django.apps import apps
from django.db import models
from django.db.models.fields.reverse_related import ForeignObjectRel

from common.permissions_matrix import Perm, check_action, permission_for


@dataclass(frozen=True)
class CountedRelation:
    key: str
    model_label: str
    action: str  # matrix action needed to see this count
    field: str = "patient"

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
    CountedRelation("invoices", "billing.Invoice", "billing.view"),  # T-40
]


def counts_for(patient: models.Model, user: object) -> dict[str, int]:
    """Smart-button counts the user may see; the others are absent (RG-30)."""
    counts: dict[str, int] = {}
    for relation in COUNTED_RELATIONS:
        if permission_for(user, relation.action) == Perm.NO:
            continue
        model = relation.model()
        counts[relation.key] = (
            model._base_manager.filter(**{relation.field: patient}).count() if model else 0
        )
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

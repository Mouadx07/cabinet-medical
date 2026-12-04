"""Clinical fields hidden from every role but the doctor (RG-30, D-11) — the single registry.

D-11 — clinical (hidden from non-doctors): everything in antecedents, allergies (incl. the
allergy badge), current treatments, medical attachments, consultations (all fields incl. vitals
and diagnosis), prescriptions and lines, certificates and letters, AI drafts, AI call records'
links to consultations.

D-11 — NOT clinical: appointment reason (administrative text, UI hint "pas de détail médical"),
coverage organism, registration number, ALD flag (needed for AMO billing), invoice lines (act
labels).

Each task that creates one of these models adds `"app_label.model": ("field", …)` here; every
serializer of such a model must use `common.serializers.RoleFilteredFieldsMixin`
(`test_rg30_every_serializer_of_a_clinical_model_uses_the_mixin` enforces it).
"""

CLINICAL_FIELDS: dict[str, tuple[str, ...]] = {
    # T-29 (EF-19 → EF-21, EF-24): the medical record lists and the attachments.
    "records.antecedent": ("type", "label", "date", "remark"),
    "records.allergy": ("substance", "dci_or_class", "type", "reaction", "severity"),
    "records.currenttreatment": ("medication", "dosage", "start_date", "end_date"),
    # T-38 (EF-42): certificates and referral letters add their texts and leave dates.
    "documents.document": (
        "type",
        "title",
        "file_name",
        "media_type",
        "size",
        "sha256",
        "purpose",
        "recipient",
        "body",
        "leave_start",
        "leave_days",
    ),
    # T-30 (EF-33 → EF-37, RG-16): every field of a consultation and of its amendments.
    "consultations.consultation": (
        "visit_reason",
        "anamnesis",
        "examination",
        "diagnosis",
        "icd10_code",
        "plan",
        "systolic",
        "diastolic",
        "heart_rate",
        "temperature",
        "weight",
        "height",
        "bmi",
        "spo2",
        "glycemia",
        "abnormal",
        "ai_sections",
        "amendments",
    ),
    "consultations.amendment": ("text", "motive"),
    # T-34 (D-11): an AI call record's link to its consultation.
    "ai_gateway.aicall": ("consultation",),
    # T-37 (EF-39, EF-40, RG-18): prescriptions, their lines and the doctor's favorites.
    "prescriptions.prescription": ("lines", "cancel_reason", "allergy_alerts"),
    "prescriptions.prescriptionline": (
        "medication",
        "medication_name",
        "label",
        "dosage",
        "form",
        "posology",
        "duration_days",
        "quantity",
        "display_name",
        "override_justification",
    ),
    "prescriptions.prescriptiontemplate": ("lines",),
    "prescriptions.templateline": (
        "medication",
        "medication_name",
        "label",
        "dosage",
        "form",
        "posology",
        "duration_days",
        "quantity",
        "display_name",
    ),
}

# D-11 "not clinical" fields, **per model** (the same name can be clinical elsewhere: a
# consultation's reason and a prescription's lines ARE clinical). Labels and names follow the
# planned models; the task that creates a model keeps its entry here in sync.
# `test_d11_non_clinical_fields_never_registered` forbids registering any of them above.
NON_CLINICAL_FIELDS: dict[str, tuple[str, ...]] = {
    "scheduling.appointment": ("reason",),
    "patients.patient": ("coverage_organism", "registration_number", "is_ald"),
    "billing.invoice": ("lines",),
    "billing.invoiceline": ("label", "act", "quantity", "unit_price", "amount"),
}


def clinical_fields_for(model_label: str) -> tuple[str, ...]:
    return CLINICAL_FIELDS.get(model_label.lower(), ())

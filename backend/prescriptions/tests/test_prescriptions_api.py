"""T-37 — prescriptions backend (EF-39, EF-40, EF-44, EF-21, RG-17, RG-18, RG-26, RG-30, D-52)."""

from collections.abc import Callable
from datetime import timedelta
from typing import Any

import pytest
from django.db import IntegrityError, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from common.clinical import CLINICAL_FIELDS
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from prescriptions.catalog import CATALOG
from prescriptions.models import (
    Medication,
    Prescription,
    PrescriptionLine,
    PrescriptionStatus,
    PrescriptionTemplate,
)
from prescriptions.tests.factories import (
    PrescriptionFactory,
    PrescriptionLineFactory,
    PrescriptionTemplateFactory,
    TemplateLineFactory,
)
from records.models import CurrentTreatment
from records.tests.factories import AllergyFactory

pytestmark = pytest.mark.django_db

JUSTIFICATION = "Allergie ancienne non confirmée, test cutané négatif en 2024."


def url(prescription: Prescription, action: str = "") -> str:
    base = f"/api/prescriptions/{prescription.pk}"
    return f"{base}/{action}" if action else base


def line(medication: Medication | None = None, **extra: Any) -> dict[str, Any]:
    data: dict[str, Any] = {
        "posology": "1 comprimé matin et soir",
        "duration_days": 7,
        "quantity": 2,
        **extra,
    }
    if medication is not None:
        data["medication"] = str(medication.pk)
    return data


def save_lines(client: APIClient, prescription: Prescription, lines: list[dict[str, Any]]) -> Any:
    prescription.refresh_from_db()
    return client.patch(
        url(prescription), {"version": prescription.version, "lines": lines}, format="json"
    )


def validate(client: APIClient, prescription: Prescription) -> Any:
    prescription.refresh_from_db()
    return client.post(url(prescription, "validate"), {"version": prescription.version})


def cancel(client: APIClient, prescription: Prescription, reason: str = "Erreur de dosage") -> Any:
    prescription.refresh_from_db()
    return client.post(
        url(prescription, "cancel"), {"version": prescription.version, "reason": reason}
    )


def validated_with(
    client: APIClient, prescription: Prescription, medication: Medication
) -> Prescription:
    assert save_lines(client, prescription, [line(medication)]).status_code == 200
    assert validate(client, prescription).status_code == 200
    prescription.refresh_from_db()
    return prescription


# --- Catalog (EF-39, Annexe B) --------------------------------------------------------------


def test_ef39_catalog_has_fifty_generics_with_dci_and_class():
    assert len(CATALOG) == 50
    assert Medication.objects.filter(is_active=True).count() >= 50
    amoxicillin = Medication.objects.get(dci="Amoxicilline", strength="1 g", form="comprimé")
    assert amoxicillin.therapeutic_class == "Pénicillines"


def test_ef39_medication_search_accent_insensitive(doctor_client):
    response = doctor_client.get("/api/medications", {"search": "PARACETAMOL"})

    assert response.status_code == 200
    names = {row["dci"] for row in response.json()["results"]}
    assert names == {"Paracétamol"}
    by_class = doctor_client.get("/api/medications", {"search": "penicilline"}).json()
    assert {row["dci"] for row in by_class["results"]} >= {"Amoxicilline"}


def test_ef39_medication_search_hides_inactive_entries(doctor_client):
    Medication.objects.filter(dci="Tramadol").update(is_active=False)

    response = doctor_client.get("/api/medications", {"search": "tramadol"})

    assert response.json()["results"] == []


def test_ef39_any_doctor_reads_a_catalogue_medication_by_id(client_for, other_doctor, paracetamol):
    """T-46 bug: the entry has no author, so the author check of drafting answered a 500."""
    response = client_for(other_doctor).get(f"/api/medications/{paracetamol.pk}")

    assert response.status_code == 200, response.content
    assert response.json()["dci"] == "Paracétamol"


def test_ef39_inactive_or_malformed_medication_id_is_404(doctor_client, paracetamol):
    Medication.objects.filter(pk=paracetamol.pk).update(is_active=False)

    inactive = doctor_client.get(f"/api/medications/{paracetamol.pk}")
    malformed = doctor_client.get("/api/medications/pas-un-uuid")

    assert inactive.status_code == 404
    assert malformed.status_code == 404
    assert malformed.json()["code"] == "not_found"


# --- Create (EF-39, RG-17) ------------------------------------------------------------------


def test_ef39_doctor_creates_draft_in_own_consultation(doctor_client, consultation, doctor):
    response = doctor_client.post(
        "/api/prescriptions", {"consultation": str(consultation.pk)}, format="json"
    )

    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "draft"
    assert body["number"] is None
    assert body["doctor"] == str(doctor.pk)
    assert body["patient"] == str(consultation.patient_id)
    assert body["lines"] == []


def test_rg17_other_doctor_cannot_create_in_a_colleague_consultation(
    client_for, other_doctor, consultation
):
    response = client_for(other_doctor).post(
        "/api/prescriptions", {"consultation": str(consultation.pk)}, format="json"
    )

    assert response.status_code == 403
    assert not Prescription.objects.exists()


def test_ef39_create_refused_on_archived_patient(doctor_client, consultation):
    Patient.objects.filter(pk=consultation.patient_id).update(status=PatientStatus.ARCHIVED)

    response = doctor_client.post(
        "/api/prescriptions", {"consultation": str(consultation.pk)}, format="json"
    )

    assert response.status_code == 400
    assert response.json()["code"] == "patient_archived"


# --- Lines (EF-39) --------------------------------------------------------------------------


def test_ef39_draft_lines_saved_catalog_and_free_text(doctor_client, draft, paracetamol):
    response = save_lines(
        doctor_client,
        draft,
        [line(paracetamol), line(label="Sérum physiologique, dosettes", quantity=1)],
    )

    assert response.status_code == 200
    lines = response.json()["lines"]
    assert [row["position"] for row in lines] == [1, 2]
    assert lines[0]["display_name"] == "Paracétamol 1 g"
    assert lines[0]["medication_name"] == "Paracétamol 1 g, comprimé"
    assert lines[1]["display_name"] == "Sérum physiologique, dosettes"
    assert response.json()["version"] == 2


@pytest.mark.parametrize(
    ("extra", "field"),
    [
        ({"duration_days": 0}, "duration_days"),
        ({"duration_days": 366}, "duration_days"),
        ({"quantity": 0}, "quantity"),
        ({"posology": ""}, "posology"),
    ],
)
def test_ef39_line_bounds_duration_and_quantity(doctor_client, draft, paracetamol, extra, field):
    response = save_lines(doctor_client, draft, [line(paracetamol, **extra)])

    assert response.status_code == 400
    assert field in response.json()["fields"]["lines"]["0"]


def test_ef39_line_needs_medication_or_label(doctor_client, draft):
    response = save_lines(doctor_client, draft, [line(label="")])

    assert response.status_code == 400
    assert "label" in response.json()["fields"]["lines"]["0"]


@pytest.mark.parametrize(
    "values",
    [
        {"quantity": 0},
        {"duration_days": 0},
        {"duration_days": 366},
        {"medication": None, "label": ""},
    ],
)
def test_ef39_line_db_checks(draft, values):
    with pytest.raises(IntegrityError), transaction.atomic():
        PrescriptionLineFactory.create(prescription=draft, **values)


def test_rg26_stale_version_409(doctor_client, draft, paracetamol):
    response = doctor_client.patch(
        url(draft), {"version": draft.version + 1, "lines": [line(paracetamol)]}, format="json"
    )

    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"


# --- Allergy alert (EF-40, RG-18, D-52) -----------------------------------------------------


def test_rg18_allergy_to_penicillines_blocks_amoxicillin(doctor_client, draft, amoxicillin):
    AllergyFactory.create(
        patient=draft.consultation.patient, substance="Pénicilline", dci_or_class="pénicillines"
    )

    response = save_lines(doctor_client, draft, [line(amoxicillin)])

    assert response.status_code == 409
    body = response.json()
    assert body["code"] == "allergy_alert"
    assert body["alerts"][0]["line"] == 0
    assert body["alerts"][0]["matched_on"] == "class"
    assert not PrescriptionLine.objects.filter(prescription=draft).exists()


def test_rg18_dci_match_blocks(doctor_client, draft, amoxicillin):
    AllergyFactory.create(
        patient=draft.consultation.patient, substance="Amoxicilline", dci_or_class=""
    )

    response = save_lines(doctor_client, draft, [line(amoxicillin)])

    assert response.status_code == 409
    assert response.json()["alerts"][0]["matched_on"] == "dci"


def test_rg18_combination_dci_matches_its_component(doctor_client, draft):
    combination = Medication.objects.get(dci="Amoxicilline + acide clavulanique")
    AllergyFactory.create(
        patient=draft.consultation.patient, substance="Amoxicilline", dci_or_class=""
    )

    assert save_lines(doctor_client, draft, [line(combination)]).status_code == 409


def test_rg18_free_text_label_matches_allergy(doctor_client, draft):
    AllergyFactory.create(
        patient=draft.consultation.patient, substance="Ibuprofène", dci_or_class="AINS"
    )

    response = save_lines(doctor_client, draft, [line(label="ibuprofene 200 mg sachet")])

    assert response.status_code == 409
    assert response.json()["alerts"][0]["matched_on"] == "dci"


def test_rg18_archived_allergy_ignored(doctor_client, draft, amoxicillin):
    AllergyFactory.create(patient=draft.consultation.patient, is_archived=True)

    assert save_lines(doctor_client, draft, [line(amoxicillin)]).status_code == 200


def test_rg18_unrelated_allergy_does_not_block(doctor_client, draft, paracetamol):
    AllergyFactory.create(patient=draft.consultation.patient)  # pénicillines

    assert save_lines(doctor_client, draft, [line(paracetamol)]).status_code == 200


def test_rg18_override_requires_10_chars(doctor_client, draft, amoxicillin):
    AllergyFactory.create(patient=draft.consultation.patient)

    response = save_lines(
        doctor_client, draft, [line(amoxicillin, override_justification="Pas grave")]
    )

    assert response.status_code == 400
    assert "override_justification" in response.json()["fields"]["lines"]["0"]


def test_rg18_justification_measured_after_trim(doctor_client, draft, amoxicillin):
    AllergyFactory.create(patient=draft.consultation.patient)

    padded = save_lines(
        doctor_client, draft, [line(amoxicillin, override_justification="   test ok      ")]
    )
    spaces = save_lines(doctor_client, draft, [line(amoxicillin, override_justification=" " * 12)])

    assert padded.status_code == 400  # 7 characters once trimmed
    assert spaces.status_code == 409  # blank: no override at all
    assert spaces.json()["code"] == "allergy_alert"


def test_rg18_override_saves_line_and_is_audited_once(doctor_client, draft, amoxicillin):
    allergy = AllergyFactory.create(patient=draft.consultation.patient)
    lines = [line(amoxicillin, override_justification=f"  {JUSTIFICATION}  ")]

    first = save_lines(doctor_client, draft, lines)
    second = save_lines(doctor_client, draft, lines)  # autosave of the same override

    assert first.status_code == second.status_code == 200
    stored = PrescriptionLine.objects.get(prescription=draft)
    assert stored.override_justification == JUSTIFICATION
    events = AuditEvent.objects.filter(action=AuditAction.PRESCRIPTION_ALLERGY_OVERRIDE)
    assert events.count() == 1
    event = events.get()
    assert event.resource_id == str(draft.pk)
    assert event.details == {
        "line_id": str(stored.pk),
        "allergy_ids": [str(allergy.pk)],
        "matched_on": ["class"],
        "justification_length": len(JUSTIFICATION),
    }
    assert JUSTIFICATION not in str(event.details)  # D-52: never the text


def test_rg18_justification_without_alert_dropped(doctor_client, draft, paracetamol):
    response = save_lines(
        doctor_client, draft, [line(paracetamol, override_justification=JUSTIFICATION)]
    )

    assert response.status_code == 200
    assert PrescriptionLine.objects.get(prescription=draft).override_justification == ""
    assert not AuditEvent.objects.filter(action=AuditAction.PRESCRIPTION_ALLERGY_OVERRIDE).exists()


def test_rg18_validate_rechecks_new_allergy(doctor_client, draft, amoxicillin):
    assert save_lines(doctor_client, draft, [line(amoxicillin)]).status_code == 200
    AllergyFactory.create(patient=draft.consultation.patient)  # added after the line

    detail = doctor_client.get(url(draft)).json()
    response = validate(doctor_client, draft)

    assert detail["allergy_alerts"][0]["matched_on"] == "class"
    assert response.status_code == 409
    assert response.json()["code"] == "allergy_alert"
    draft.refresh_from_db()
    assert draft.status == PrescriptionStatus.DRAFT


def test_rg18_validate_accepts_justified_override(doctor_client, draft, amoxicillin):
    AllergyFactory.create(patient=draft.consultation.patient)
    save_lines(doctor_client, draft, [line(amoxicillin, override_justification=JUSTIFICATION)])

    response = validate(doctor_client, draft)

    assert response.status_code == 200
    event = AuditEvent.objects.get(action=AuditAction.PRESCRIPTION_VALIDATE)
    assert event.details["allergy_overrides"] == 1


# --- Validate (RG-17, EF-21) ----------------------------------------------------------------


def test_rg17_validate_requires_one_line(doctor_client, draft):
    response = validate(doctor_client, draft)

    assert response.status_code == 400
    assert response.json()["code"] == "prescription_empty"


def test_rg17_only_consultation_author_validates(client_for, other_doctor, draft, paracetamol):
    PrescriptionLineFactory.create(prescription=draft, medication=paracetamol)

    response = client_for(other_doctor).post(url(draft, "validate"), {"version": draft.version})

    assert response.status_code == 403
    draft.refresh_from_db()
    assert draft.status == PrescriptionStatus.DRAFT


def test_rg17_number_format_ord_year_sequence(doctor_client, doctor, paracetamol):
    first = PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))
    second = PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))

    one = validated_with(doctor_client, first, paracetamol)
    two = validated_with(doctor_client, second, paracetamol)

    year = timezone.localdate().year
    assert one.number == f"ORD-{year}-00001"
    assert two.number == f"ORD-{year}-00002"
    assert one.validated_at is not None


def test_rg17_validated_prescription_is_immutable(doctor_client, draft, paracetamol):
    validated_with(doctor_client, draft, paracetamol)

    response = save_lines(doctor_client, draft, [line(label="Autre médicament")])

    assert response.status_code == 409
    assert response.json()["code"] == "prescription_not_draft"
    assert PrescriptionLine.objects.get(prescription=draft).medication == paracetamol


def test_rg17_non_draft_patch_validate_cancel_returns_409(doctor_client, draft, paracetamol):
    validated_with(doctor_client, draft, paracetamol)

    second_validate = validate(doctor_client, draft)
    assert cancel(doctor_client, draft).status_code == 200
    second_cancel = cancel(doctor_client, draft)
    patch_cancelled = save_lines(doctor_client, draft, [line(paracetamol)])

    assert second_validate.status_code == 409
    assert second_validate.json()["code"] == "prescription_not_draft"
    assert second_cancel.status_code == 409
    assert second_cancel.json()["code"] == "prescription_cancelled"
    assert patch_cancelled.status_code == 409
    assert patch_cancelled.json()["code"] == "prescription_not_draft"


def test_rg26_validate_and_cancel_stale_version_409(doctor_client, draft, paracetamol):
    PrescriptionLineFactory.create(prescription=draft, medication=paracetamol)

    stale_validate = doctor_client.post(url(draft, "validate"), {"version": draft.version + 1})
    stale_cancel = doctor_client.post(
        url(draft, "cancel"), {"version": draft.version + 1, "reason": "Erreur de saisie"}
    )
    missing = doctor_client.post(url(draft, "validate"), {})

    assert stale_validate.status_code == stale_cancel.status_code == 409
    assert stale_validate.json()["code"] == stale_cancel.json()["code"] == "stale_version"
    assert missing.status_code == 400
    assert "version" in missing.json()["fields"]


def test_rg17_validate_refused_on_archived_patient(doctor_client, draft, paracetamol):
    PrescriptionLineFactory.create(prescription=draft, medication=paracetamol)
    Patient.objects.filter(pk=draft.consultation.patient_id).update(status=PatientStatus.ARCHIVED)

    response = validate(doctor_client, draft)

    assert response.status_code == 400
    assert response.json()["code"] == "patient_archived"


def test_ef21_validation_adds_current_treatments(doctor_client, draft, paracetamol):
    save_lines(
        doctor_client,
        draft,
        [
            line(paracetamol, duration_days=5),
            line(label="Pommade cicatrisante", duration_days=None),
        ],
    )

    validate(doctor_client, draft)

    treatments = CurrentTreatment.objects.filter(patient=draft.consultation.patient).order_by(
        "prescription_line__position"
    )
    today = timezone.localdate()
    assert [(t.medication, t.dosage) for t in treatments] == [
        ("Paracétamol 1 g", "1 comprimé matin et soir"),
        ("Pommade cicatrisante", "1 comprimé matin et soir"),
    ]
    assert treatments[0].start_date == today
    assert treatments[0].end_date == today + timedelta(days=4)
    assert treatments[1].end_date is None


def test_ef57_validate_and_cancel_audited_without_clinical_content(
    doctor_client, draft, paracetamol
):
    validated = validated_with(doctor_client, draft, paracetamol)
    cancel(doctor_client, draft, reason="Erreur de dosage")

    validate_event = AuditEvent.objects.get(action=AuditAction.PRESCRIPTION_VALIDATE)
    cancel_event = AuditEvent.objects.get(action=AuditAction.PRESCRIPTION_CANCEL)
    assert validate_event.details == {
        "number": validated.number,
        "line_count": 1,
        "allergy_overrides": 0,
    }
    assert cancel_event.details == {
        "number": validated.number,
        "was_validated": True,
        "archived_treatments": 1,
    }
    clinical = {name for fields in CLINICAL_FIELDS.values() for name in fields}
    for event in (validate_event, cancel_event):
        assert not set(event.details) & clinical
        assert "Erreur de dosage" not in str(event.details)
        assert "Paracétamol" not in str(event.details)


# --- Cancel (RG-17) -------------------------------------------------------------------------


def test_rg17_cancel_keeps_prescription_with_reason(doctor_client, draft, paracetamol):
    validated = validated_with(doctor_client, draft, paracetamol)

    response = cancel(doctor_client, draft, reason="  Erreur de dosage  ")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["number"] == validated.number
    assert body["cancel_reason"] == "Erreur de dosage"
    assert body["cancelled_at"] is not None
    listed = doctor_client.get(
        "/api/prescriptions", {"patient": str(draft.consultation.patient_id)}
    )
    assert [row["status"] for row in listed.json()["results"]] == ["cancelled"]


def test_rg17_cancel_requires_a_reason(doctor_client, draft):
    response = doctor_client.post(url(draft, "cancel"), {"version": draft.version, "reason": "  "})

    assert response.status_code == 400
    assert "reason" in response.json()["fields"]


def test_rg17_cancelled_is_terminal(doctor_client, draft):
    assert cancel(doctor_client, draft).status_code == 200  # a draft can be cancelled too

    assert validate(doctor_client, draft).status_code == 409
    assert cancel(doctor_client, draft).status_code == 409


def test_ef21_cancel_archives_treatments(doctor_client, draft, paracetamol):
    validated_with(doctor_client, draft, paracetamol)
    treatment = CurrentTreatment.objects.get(prescription_line__prescription=draft)

    cancel(doctor_client, draft)

    treatment.refresh_from_db()
    assert treatment.is_archived
    assert treatment.version == 2


def test_rg17_cancel_by_other_doctor_forbidden(client_for, other_doctor, draft):
    response = client_for(other_doctor).post(
        url(draft, "cancel"), {"version": draft.version, "reason": "Erreur"}
    )

    assert response.status_code == 403


# --- Renew (EF-44) --------------------------------------------------------------------------


def test_ef44_renew_creates_identical_draft(doctor_client, doctor, draft, paracetamol, amoxicillin):
    AllergyFactory.create(patient=draft.consultation.patient)
    save_lines(
        doctor_client,
        draft,
        [line(paracetamol), line(amoxicillin, override_justification=JUSTIFICATION)],
    )
    validate(doctor_client, draft)
    today = ConsultationFactory.create(doctor=doctor, patient=draft.consultation.patient)

    response = doctor_client.post(
        url(draft, "renew"), {"consultation": str(today.pk)}, format="json"
    )

    assert response.status_code == 201
    body = response.json()
    assert body["status"] == "draft"
    assert body["number"] is None
    assert body["consultation"] == str(today.pk)
    assert body["renewed_from"] == str(draft.pk)
    fields = ("medication", "label", "dosage", "form", "posology", "duration_days", "quantity")
    original = doctor_client.get(url(draft)).json()["lines"]
    assert [{f: row[f] for f in fields} for row in body["lines"]] == [
        {f: row[f] for f in fields} for row in original
    ]
    assert [row["override_justification"] for row in body["lines"]] == ["", ""]
    assert body["allergy_alerts"][0]["line"] == 1  # to be justified again before validation


def test_ef44_renew_defaults_to_the_same_consultation(doctor_client, draft, paracetamol):
    validated_with(doctor_client, draft, paracetamol)

    response = doctor_client.post(url(draft, "renew"), {}, format="json")

    assert response.status_code == 201
    assert response.json()["consultation"] == str(draft.consultation_id)


def test_ef44_renew_refused_for_draft_or_cancelled_source(doctor_client, draft, consultation):
    cancelled = PrescriptionFactory.create(consultation=consultation, status="cancelled")

    for source in (draft, cancelled):
        response = doctor_client.post(url(source, "renew"), {}, format="json")
        assert response.status_code == 409
        assert response.json()["code"] == "prescription_not_renewable"


def test_ef44_renew_other_patient_consultation_400(doctor_client, doctor, draft, paracetamol):
    validated_with(doctor_client, draft, paracetamol)
    elsewhere = ConsultationFactory.create(doctor=doctor)

    response = doctor_client.post(
        url(draft, "renew"), {"consultation": str(elsewhere.pk)}, format="json"
    )

    assert response.status_code == 400
    assert "consultation" in response.json()["fields"]


def test_ef44_renew_by_non_author_of_target_403(
    client_for, doctor_client, other_doctor, draft, paracetamol
):
    validated_with(doctor_client, draft, paracetamol)
    theirs = ConsultationFactory.create(doctor=other_doctor, patient=draft.consultation.patient)

    into_source = client_for(other_doctor).post(url(draft, "renew"), {}, format="json")
    into_own = client_for(other_doctor).post(
        url(draft, "renew"), {"consultation": str(theirs.pk)}, format="json"
    )

    assert into_source.status_code == 403  # the source consultation is not theirs
    assert into_own.status_code == 201  # shared care: renewed in their own consultation
    assert into_own.json()["doctor"] == str(other_doctor.pk)


# --- Favorite templates (EF-39, RG-27) ------------------------------------------------------


def test_ef39_template_lines_copied_and_scoped_to_owner(
    doctor_client, client_for, other_doctor, doctor, consultation, amoxicillin
):
    created = doctor_client.post(
        "/api/prescription-templates",
        {"name": "Angine", "lines": [line(amoxicillin)]},
        format="json",
    )
    assert created.status_code == 201
    template_id = created.json()["id"]

    prescription = doctor_client.post(
        "/api/prescriptions",
        {"consultation": str(consultation.pk), "template": template_id},
        format="json",
    )
    others = client_for(other_doctor).get("/api/prescription-templates").json()

    assert prescription.status_code == 201
    lines = prescription.json()["lines"]
    assert [(row["medication"], row["posology"], row["quantity"]) for row in lines] == [
        (str(amoxicillin.pk), "1 comprimé matin et soir", 2)
    ]
    assert others["results"] == []


def test_ef39_other_doctor_template_404(client_for, other_doctor, doctor, consultation):
    template = PrescriptionTemplateFactory.create(doctor=doctor)
    TemplateLineFactory.create(template=template)
    theirs = ConsultationFactory.create(doctor=other_doctor)

    detail = client_for(other_doctor).get(f"/api/prescription-templates/{template.pk}")
    used = client_for(other_doctor).post(
        "/api/prescriptions",
        {"consultation": str(theirs.pk), "template": str(template.pk)},
        format="json",
    )

    assert detail.status_code == 404
    assert used.status_code == 400
    assert "template" in used.json()["fields"]


def test_ef39_template_rename_and_duplicate_name(doctor_client, doctor, paracetamol):
    PrescriptionTemplateFactory.create(doctor=doctor, name="Fièvre")
    template = PrescriptionTemplateFactory.create(doctor=doctor, name="Douleur")

    duplicate = doctor_client.patch(
        f"/api/prescription-templates/{template.pk}",
        {"version": template.version, "name": "Fièvre"},
        format="json",
    )
    renamed = doctor_client.patch(
        f"/api/prescription-templates/{template.pk}",
        {"version": template.version, "name": "Douleur aiguë", "lines": [line(paracetamol)]},
        format="json",
    )

    assert duplicate.status_code == 400
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Douleur aiguë"
    assert len(renamed.json()["lines"]) == 1


def test_rg27_template_archived_not_deleted(doctor_client, doctor, consultation):
    template = PrescriptionTemplateFactory.create(doctor=doctor)

    archived = doctor_client.post(
        f"/api/prescription-templates/{template.pk}/archive", {"version": template.version}
    )
    listed = doctor_client.get("/api/prescription-templates").json()
    used = doctor_client.post(
        "/api/prescriptions",
        {"consultation": str(consultation.pk), "template": str(template.pk)},
        format="json",
    )
    deleted = doctor_client.delete(f"/api/prescription-templates/{template.pk}")

    assert archived.status_code == 200
    assert archived.json()["is_archived"] is True
    assert PrescriptionTemplate.objects.filter(pk=template.pk).exists()
    assert listed["results"] == []
    assert used.status_code == 400
    assert deleted.status_code in {403, 405}  # no DELETE route: the matrix fails closed
    assert PrescriptionTemplate.objects.filter(pk=template.pk, is_archived=True).exists()


# --- Permissions and field filtering (RG-30, §3.2) ------------------------------------------


@pytest.mark.parametrize("role", [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN])
def test_rg30_non_doctor_403_on_every_prescription_endpoint(
    client_for: Callable[[User], APIClient],
    role: str,
    draft: Prescription,
    consultation: Consultation,
):
    api = client_for(UserFactory.create(role=role))
    calls = [
        api.get("/api/prescriptions"),
        api.get(url(draft)),
        api.post("/api/prescriptions", {"consultation": str(consultation.pk)}, format="json"),
        api.patch(url(draft), {"version": 1, "lines": []}, format="json"),
        api.post(url(draft, "validate"), {"version": 1}),
        api.post(url(draft, "cancel"), {"version": 1, "reason": "Erreur"}),
        api.post(url(draft, "renew"), {}, format="json"),
        api.get("/api/medications"),
        api.get("/api/prescription-templates"),
        api.post("/api/prescription-templates", {"name": "X", "lines": []}, format="json"),
    ]

    assert [response.status_code for response in calls] == [403] * len(calls)


def test_rg30_prescription_serializers_drop_clinical_fields_for_non_doctors(draft, paracetamol):
    from rest_framework.test import APIRequestFactory

    from prescriptions.serializers import PrescriptionSerializer

    PrescriptionLineFactory.create(prescription=draft, medication=paracetamol)
    request = APIRequestFactory().get("/")
    request.user = UserFactory.create(role=Role.SECRETAIRE)

    data = PrescriptionSerializer(draft, context={"request": request}).data

    assert "lines" not in data
    assert "allergy_alerts" not in data
    assert "cancel_reason" not in data


def test_ef39_consultation_status_does_not_matter(doctor_client, doctor, patient):
    finalized = ConsultationFactory.create(
        doctor=doctor, patient=patient, status=ConsultationStatus.FINALIZED
    )

    response = doctor_client.post(
        "/api/prescriptions", {"consultation": str(finalized.pk)}, format="json"
    )

    assert response.status_code == 201


def test_ef39_list_filters_by_patient_and_status(doctor_client, doctor):
    mine = PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))
    PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))
    PrescriptionFactory.create(
        consultation=ConsultationFactory.create(doctor=doctor, patient=PatientFactory.create()),
        status="validated",
    )

    by_patient = doctor_client.get(
        "/api/prescriptions", {"patient": str(mine.consultation.patient_id)}
    ).json()
    validated = doctor_client.get("/api/prescriptions", {"status": "validated"}).json()

    assert [row["id"] for row in by_patient["results"]] == [str(mine.pk)]
    assert len(validated["results"]) == 1


def test_ef39_list_rows_carry_patient_identity(doctor_client, doctor):
    patient = PatientFactory.create(first_name="Youssef", last_name="Amrani")
    PrescriptionFactory.create(
        consultation=ConsultationFactory.create(doctor=doctor, patient=patient)
    )

    row = doctor_client.get("/api/prescriptions").json()["results"][0]

    assert row["patient_detail"] == {
        "id": str(patient.pk),
        "file_number": patient.file_number,
        "first_name": "Youssef",
        "last_name": "Amrani",
    }


def test_ef15_prescription_list_searches_patient_name(doctor_client, doctor):
    patient = PatientFactory.create(first_name="Hélène", last_name="Bennani")
    found = PrescriptionFactory.create(
        consultation=ConsultationFactory.create(doctor=doctor, patient=patient)
    )
    PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))

    rows = doctor_client.get("/api/prescriptions", {"search": "HELENE"}).json()["results"]

    assert [row["id"] for row in rows] == [str(found.pk)]


def test_ef39_prescription_list_filters_by_creation_day(doctor_client, doctor):
    today = PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))
    old = PrescriptionFactory.create(consultation=ConsultationFactory.create(doctor=doctor))
    Prescription.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(days=40))
    day = timezone.localdate().isoformat()

    rows = doctor_client.get("/api/prescriptions", {"date_from": day, "date_to": day}).json()[
        "results"
    ]

    assert [row["id"] for row in rows] == [str(today.pk)]

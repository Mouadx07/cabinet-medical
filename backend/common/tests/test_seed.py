"""T-25 — deterministic demo seed (Annexe B): `manage.py seed`."""

import hashlib
import json
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from django.core.management import CommandError, call_command
from django.db.models import Model

from accounts.models import PasswordHistory, Role, User
from accounts.tests.factories import UserFactory
from billing.models import CreditNote, Invoice, InvoiceLine, InvoiceStatus, Payment, Refund
from common.models import YearlyCounter
from common.seed import PATIENT_COUNT, patient_rows, run_seed, stable_id
from consultations.models import Consultation, ConsultationStatus
from patients.models import Patient, PatientStatus
from patients.services import find_duplicates, merge_patients
from prescriptions.models import Medication, Prescription, PrescriptionLine
from records.models import Allergy, Antecedent, CurrentTreatment
from scheduling.models import Appointment, AppointmentStatusHistory
from settings_app.models import (
    Act,
    AppointmentType,
    ClinicSettings,
    Closure,
    ClosureKind,
    DoctorProfile,
    OpeningHours,
    ReimbursementRule,
)

pytestmark = pytest.mark.django_db

PASSWORD = "Cabinet-Demo-Seed-2026"  # noqa: S105 - fictitious test credential
SEED_TODAY = date(2026, 12, 7)
DEMO_EMAILS = [
    "dr.benali@medicab.test",
    "dr.elidrissi@medicab.test",
    "secretariat@medicab.test",
    "responsable@medicab.test",
    "admin@medicab.test",
]
SEEDED_MODELS: list[type[Model]] = [
    User,
    PasswordHistory,
    Patient,
    ClinicSettings,
    OpeningHours,
    Closure,
    Act,
    AppointmentType,
    ReimbursementRule,
    DoctorProfile,
    YearlyCounter,
    Appointment,
    AppointmentStatusHistory,
    Consultation,
    Antecedent,
    Allergy,
    Medication,
    Prescription,
    PrescriptionLine,
    CurrentTreatment,
    Invoice,
    InvoiceLine,
    Payment,
    CreditNote,
    Refund,
]
# Fingerprint of the 200 generated patients: changes only if the generator or its lists change.
PATIENTS_SHA256 = "d82c078335c7be500cc4d6d67152a7ba26fbea2a66e38f4b65e062f05c081985"


@pytest.fixture
def demo_password(monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setenv("DEMO_PASSWORD", PASSWORD)
    monkeypatch.setenv("SEED_TODAY", SEED_TODAY.isoformat())  # D-49: a fixed agenda
    return PASSWORD


def seed() -> None:
    call_command("seed", stdout=_Sink())


class _Sink:
    def write(self, *_args: Any, **_kwargs: Any) -> None:
        pass

    def flush(self) -> None:
        pass


def snapshot() -> dict[str, list[dict[str, Any]]]:
    """Every row of every seeded table, every column (timestamps and versions included)."""
    return {
        model.__name__: sorted(
            model._base_manager.values(), key=lambda row: str(row.get("id") or row.get("pk"))
        )
        for model in SEEDED_MODELS
    }


def test_annexe_b_seed_creates_staff_settings_and_200_patients(demo_password: str) -> None:
    seed()

    staff = User.objects.filter(email__in=DEMO_EMAILS)
    assert sorted(staff.values_list("roles", flat=True)) == sorted(
        [[Role.MEDECIN], [Role.MEDECIN], [Role.SECRETAIRE], [Role.RESPONSABLE], [Role.ADMIN]]
    )
    assert all(user.is_active and not user.must_change_password for user in staff)
    assert Patient.objects.filter(file_number__startswith="P-2025-").count() == PATIENT_COUNT
    assert Patient.objects.filter(status=PatientStatus.ARCHIVED).count() == 2

    assert ClinicSettings.objects.get().name == "Cabinet médical Al Amal"
    open_days = OpeningHours.objects.filter(is_open=True).values_list("weekday", flat=True)
    assert list(open_days) == [0, 1, 2, 3, 4, 5]
    assert Act.objects.filter(is_active=True).count() == 10
    assert Act.objects.get(code="CS").price == Decimal("200.00")
    types = {t.label: t.default_act.code for t in AppointmentType.objects.all() if t.default_act}
    assert types == {"Première visite": "PV", "Consultation": "CS", "Contrôle": "CTRL"}
    profiles = DoctorProfile.objects.filter(user__email__in=DEMO_EMAILS)
    assert sorted(profiles.values_list("inpe", flat=True)) == ["100245678", "100245679"]
    holidays = Closure.objects.filter(kind=ClosureKind.HOLIDAY, is_active=True)
    assert holidays.filter(start_date=date(2026, 11, 18)).exists()
    assert holidays.filter(start_date__year=2027).exists()


def test_ef64_seed_default_rules_marked_to_verify(demo_password: str) -> None:
    seed()

    rules = ReimbursementRule.objects.select_related("act")
    assert rules.count() == 30  # 10 acts x CNSS, CNOPS, AMO Tadamon (D-60)
    assert set(rules.values_list("organism", flat=True)) == {"CNSS", "CNOPS", "AMO_TADAMON"}
    assert all(rule.to_verify and rule.is_active for rule in rules)  # « à vérifier » (EF-64)
    cs = {rule.organism: rule for rule in rules if rule.act.code == "CS"}
    assert (cs["CNSS"].base, cs["CNSS"].rate) == (Decimal("80.00"), Decimal("70.00"))
    assert cs["CNOPS"].rate == Decimal("80.00")
    assert all(rule.ald_rate == Decimal("100.00") for rule in cs.values())


def test_t25_seed_twice_yields_identical_data(demo_password: str) -> None:
    seed()
    first = snapshot()

    report = run_seed(demo_password, SEED_TODAY)

    assert not report.changed
    assert snapshot() == first


def test_t25_ids_are_stable_across_databases(demo_password: str) -> None:
    seed()

    patient = Patient.objects.get(file_number="P-2025-00001")
    assert patient.pk == stable_id("patient", 1)
    assert User.objects.get(email="dr.benali@medicab.test").pk == stable_id("user", "medecin-1")
    assert Act.objects.get(code="ECG").pk == stable_id("act", "ECG")


def test_t25_generated_patients_are_deterministic() -> None:
    rows = patient_rows()

    assert rows == patient_rows()
    digest = hashlib.sha256(json.dumps(rows, default=str, sort_keys=True).encode()).hexdigest()
    assert digest == PATIENTS_SHA256


def test_rg06_rg05_seeded_patients_are_valid(demo_password: str) -> None:
    seed()

    patients = list(Patient.objects.filter(file_number__startswith="P-2025-"))
    for patient in patients:
        patient.clean_fields(exclude=["search_text"])  # RG-06 validators
    cins = [p.cin for p in patients if p.cin]
    phones = [p.phone for p in patients]
    assert len(cins) == len(set(cins)) and len(cins) > 100
    assert len(phones) == len(set(phones))
    years = [p.birth_date.year for p in patients]
    assert min(years) < 1950 and max(years) > 2015  # seniors and children
    assert {p.sex for p in patients} == {"F", "M"}
    assert any(p.is_ald for p in patients)
    assert all(p.cin is None for p in patients if p.birth_date >= date(2008, 1, 1))
    # RG-05: patient 200 is a suspected duplicate of patient 23 (same identity, no CIN).
    twin = Patient.objects.get(file_number="P-2025-00200")
    matches = find_duplicates(
        last_name=twin.last_name,
        first_name=twin.first_name,
        birth_date=twin.birth_date,
        exclude=twin,
    )
    assert [m.patient.file_number for m in matches] == ["P-2025-00023"]


def test_rg07_seed_reserves_its_file_numbers(demo_password: str) -> None:
    seed()

    counter = YearlyCounter.objects.get(key="patient", year=2025)
    assert counter.last_value == PATIENT_COUNT


def test_rg26_seed_restores_edited_demo_rows_and_keeps_user_rows(demo_password: str) -> None:
    seed()
    patient = Patient.objects.get(file_number="P-2025-00010")
    seeded_phone, version = patient.phone, patient.version
    Patient.objects.filter(pk=patient.pk).update(phone="0600000000")
    Act.objects.filter(code="CS").update(price=Decimal("999.00"))
    own_act = Act.objects.create(code="TEST", label="Acte du cabinet", price=Decimal("10.00"))

    report = run_seed(demo_password, SEED_TODAY)

    patient.refresh_from_db()
    assert patient.phone == seeded_phone
    assert patient.version == version + 1  # RG-26: restored through update_with_version
    assert Act.objects.get(code="CS").price == Decimal("200.00")
    assert Act.objects.filter(pk=own_act.pk, price=Decimal("10.00")).exists()  # RG-27
    assert report.updated == {"patients": 1, "actes": 1}


def test_t25_seed_resets_a_changed_demo_password(demo_password: str) -> None:
    seed()
    doctor = User.objects.get(email="dr.benali@medicab.test")
    doctor.set_password("Un-Autre-Mot-De-Passe-42")
    doctor.save()
    version = doctor.version

    seed()

    doctor.refresh_from_db()
    assert doctor.check_password(demo_password)
    assert doctor.version == version + 1  # D-45: a reset bumps the version
    assert PasswordHistory.objects.filter(user=doctor).count() == 3  # D-34 history


def test_annexe_b_demo_password_comes_from_the_environment(demo_password: str) -> None:
    seed()

    for email in DEMO_EMAILS:
        assert User.objects.get(email=email).check_password(demo_password)


def test_annexe_b_missing_demo_password_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DEMO_PASSWORD", raising=False)

    with pytest.raises(CommandError, match="DEMO_PASSWORD"):
        seed()

    assert not User.objects.filter(email__in=DEMO_EMAILS).exists()
    assert not Patient.objects.exists()


def test_rg03_weak_demo_password_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DEMO_PASSWORD", "court")

    with pytest.raises(CommandError, match="DEMO_PASSWORD refusé"):
        seed()

    assert not Patient.objects.exists()


def test_ef16_merged_demo_patient_is_left_as_is(demo_password: str) -> None:
    seed()
    actor = UserFactory.create(role=Role.MEDECIN)
    source = Patient.objects.get(file_number="P-2025-00200")
    target = Patient.objects.get(file_number="P-2025-00023")
    merge_patients(
        actor,
        target,
        source,
        target_version=target.version,
        source_version=source.version,
        confirm=True,
    )

    report = run_seed(demo_password, SEED_TODAY)

    source.refresh_from_db()
    target.refresh_from_db()
    assert source.status == PatientStatus.MERGED
    assert target.status == PatientStatus.ACTIVE
    assert report.skipped == [
        "P-2025-00023 (fiche conservée d’une fusion)",
        "P-2025-00200 (fusionné)",
    ]


def test_ef60_seed_fills_a_year_without_holidays_and_keeps_corrected_ones(
    demo_password: str,
) -> None:
    holidays = Closure.objects.filter(kind=ClosureKind.HOLIDAY, doctor=None)
    holidays.filter(start_date__year=2026).delete()
    estimate = holidays.get(start_date=date(2027, 3, 10))
    holidays.filter(pk=estimate.pk).update(
        start_date=date(2027, 3, 9), end_date=date(2027, 3, 10), reason="Aïd Al Fitr"
    )

    seed()

    assert holidays.filter(start_date__year=2026).count() == 15
    assert holidays.filter(start_date=date(2026, 11, 18), reason="Fête de l’Indépendance").exists()
    assert holidays.filter(start_date__year=2027).count() == 15
    assert not holidays.filter(start_date=date(2027, 3, 10)).exists()  # correction kept


# --- T-29: antecedents and allergies (Annexe B) ---------------------------------------------


def test_annexe_b_seed_gives_patients_antecedents_and_allergies(demo_password: str) -> None:
    from common.seed_records import record_rows

    seed()

    antecedents, allergies = record_rows()
    assert record_rows() == (antecedents, allergies)  # deterministic
    assert Antecedent.objects.count() == len(antecedents) > PATIENT_COUNT // 2
    assert Allergy.objects.count() == len(allergies) > 20
    assert set(Antecedent.objects.values_list("type", flat=True)) == {
        "medical",
        "surgical",
        "family",
        "habit",
    }
    first = Patient.objects.get(file_number="P-2025-00001")
    assert {a.pk for a in Antecedent.objects.filter(patient=first)} == {
        row["id"] for row in antecedents if row["patient_id"] == first.pk
    }


def test_rg26_seed_restores_an_edited_demo_allergy_and_keeps_user_lines(
    demo_password: str,
) -> None:
    from records.tests.factories import AllergyFactory

    seed()
    allergy = Allergy.objects.order_by("id").first()
    assert allergy is not None
    Allergy.objects.filter(pk=allergy.pk).update(severity="mild", is_archived=True)
    mine = AllergyFactory.create(patient=allergy.patient, substance="Kiwi")

    report = run_seed(demo_password, SEED_TODAY)

    allergy.refresh_from_db()
    assert (allergy.is_archived, allergy.version) == (False, 2)
    assert report.updated == {"allergies": 1}
    assert Allergy.objects.filter(pk=mine.pk, substance="Kiwi").exists()


def test_ef16_seed_does_not_move_record_lines_back_after_a_merge(demo_password: str) -> None:
    from records.tests.factories import AntecedentFactory

    seed()
    source = Patient.objects.get(file_number="P-2025-00200")
    target = Patient.objects.get(file_number="P-2025-00023")
    line = AntecedentFactory.create(patient=source, label="Ligne de la fiche fusionnée")
    demo_lines = list(Antecedent.objects.filter(patient=source).exclude(pk=line.pk))
    merge_patients(
        UserFactory.create(role=Role.MEDECIN),
        target,
        source,
        target_version=target.version,
        source_version=source.version,
        confirm=True,
    )

    run_seed(demo_password, SEED_TODAY)

    assert not Antecedent.objects.filter(patient=source).exists()
    for demo in demo_lines:
        demo.refresh_from_db()
        assert demo.patient_id == target.pk


def test_t31_seed_gives_each_past_visit_a_finalized_consultation_with_vitals(
    demo_password: str,
) -> None:
    from consultations.services import compute_bmi

    seed()

    done = Appointment.objects.filter(status="done", patient__file_number__startswith="P-2025-")
    consultations = Consultation.objects.filter(appointment__in=done)
    assert consultations.count() == done.count() > 100  # RG-14: one per visit
    assert not consultations.exclude(status=ConsultationStatus.FINALIZED).exists()
    sample = consultations.order_by("id").first()
    assert sample is not None
    assert sample.pk == stable_id("consultation", str(sample.appointment_id))
    assert sample.systolic is not None and sample.diastolic is not None
    assert sample.systolic > sample.diastolic  # RG-15
    assert sample.bmi == compute_bmi(sample.weight, sample.height)
    # Some demo patients are hypertensive, so the trend shows the RG-15 warning colour.
    assert consultations.filter(systolic__gte=140).exists()
    assert consultations.filter(systolic__lt=140, diastolic__lt=90).exists()


def test_rg16_seed_never_changes_a_finalized_consultation_and_keeps_doctors_ones(
    demo_password: str,
) -> None:
    seed()
    consultation = Consultation.objects.order_by("id").first()
    assert consultation is not None
    count = Consultation.objects.count()

    report = run_seed(demo_password, SEED_TODAY)

    assert "consultations" not in report.created
    assert Consultation.objects.count() == count
    consultation_again = Consultation.objects.get(pk=consultation.pk)
    assert consultation_again.version == consultation.version
    assert consultation_again.systolic == consultation.systolic


def test_t37_seed_gives_validated_prescriptions_without_allergy_conflicts(
    demo_password: str,
) -> None:
    from prescriptions.services import prescription_alerts

    seed()

    prescriptions = Prescription.objects.select_related("consultation__patient")
    assert prescriptions.count() > 20
    assert not prescriptions.exclude(status="validated").exists()
    numbers = list(prescriptions.order_by("validated_at", "id").values_list("number", flat=True))
    assert len(set(numbers)) == len(numbers)
    assert all(str(number).startswith("ORD-") for number in numbers)
    assert Medication.objects.filter(is_active=True).count() >= 50
    for prescription in prescriptions:
        assert prescription.pk == stable_id("prescription", str(prescription.consultation_id))
        assert prescription.lines.exists()
        assert prescription_alerts(prescription) == []  # RG-18: no demo override
    # EF-21: each line of a validated prescription is a current treatment.
    from_prescriptions = CurrentTreatment.objects.filter(prescription_line__isnull=False)
    assert from_prescriptions.count() == PrescriptionLine.objects.count()

    report = run_seed(demo_password, SEED_TODAY)

    assert "prescriptions" not in report.created


# --- T-45: invoices, payments, credit notes (RG-20 → RG-25) -------------------------------


def test_t45_seed_bills_the_visits_with_every_invoice_status(demo_password: str) -> None:
    seed()

    statuses = set(Invoice.objects.values_list("status", flat=True))
    assert statuses == set(InvoiceStatus.values)
    assert Invoice.objects.filter(issued_at__isnull=False).count() > 500
    assert Payment.objects.count() > 400
    assert CreditNote.objects.exists() and Refund.objects.exists()
    assert {"cash", "card", "cheque"} <= set(Payment.objects.values_list("mode", flat=True))
    # SEED_TODAY: some visits are still « À facturer », some invoices are drafts.
    finalized_today = Consultation.objects.filter(finalized_at__date=SEED_TODAY)
    assert finalized_today.filter(invoices__isnull=True).exists()
    assert Invoice.objects.filter(status=InvoiceStatus.DRAFT, consultation__in=finalized_today)
    assert not Invoice.objects.filter(
        status=InvoiceStatus.DRAFT, issued_at__date__lt=SEED_TODAY
    ).exists()
    # Every invoice belongs to a finalized consultation of its own patient (EF-38).
    for invoice in Invoice.objects.select_related("consultation"):
        assert invoice.consultation is not None
        assert invoice.consultation.patient_id == invoice.patient_id
        assert invoice.pk == stable_id("invoice", str(invoice.consultation_id))


def test_rg20_rg24_rg25_seeded_amounts_match_the_billing_services(demo_password: str) -> None:
    from billing.services import _amounts

    seed()

    invoices = Invoice.objects.all()
    assert invoices.filter(discount__gt=0).exists()
    for invoice in invoices:
        stored = {name: getattr(invoice, name) for name in _amounts(invoice)}
        assert stored == _amounts(invoice), invoice.number
    for note in CreditNote.objects.select_related("invoice"):
        assert note.reason  # RG-25
        assert note.invoice.issued_at is not None
        assert note.issued_at > note.invoice.issued_at
        refund = Refund.objects.filter(credit_note=note).first()
        if refund is not None:
            assert refund.amount == note.amount
            assert note.invoice.status == InvoiceStatus.PAID
        else:
            assert note.invoice.status == InvoiceStatus.CANCELLED


def test_rg21_rg22_seeded_numbers_are_gapless_in_issue_order(demo_password: str) -> None:
    seed()

    for model, key, prefix in ((Invoice, "invoice", "FAC"), (CreditNote, "credit_note", "AV")):
        rows = model.objects.exclude(number=None).order_by("issued_at", "id")
        by_year: dict[int, list[str]] = {}
        for row in rows:
            by_year.setdefault(int(str(row.number)[len(prefix) + 1 :][:4]), []).append(
                str(row.number)
            )
        for year, numbers in by_year.items():
            assert numbers == [f"{prefix}-{year}-{n:05d}" for n in range(1, len(numbers) + 1)]
            assert YearlyCounter.objects.get(key=key, year=year).last_value == len(numbers)
    assert not Invoice.objects.filter(status=InvoiceStatus.DRAFT).exclude(number=None).exists()


def test_rg21_seed_never_changes_an_invoice_and_keeps_a_users_invoice(
    demo_password: str,
) -> None:
    from billing.services import create_draft

    seed()
    issued = Invoice.objects.filter(status=InvoiceStatus.PAID).order_by("id").first()
    assert issued is not None
    count = Invoice.objects.count()
    # A visit of the day not invoiced by the seed, then invoiced by the doctor.
    free = (
        Consultation.objects.filter(finalized_at__date=SEED_TODAY, invoices__isnull=True)
        .order_by("id")
        .first()
    )
    assert free is not None
    users_invoice = create_draft(free.doctor, free.patient, consultation=free)

    report = run_seed(demo_password, SEED_TODAY)

    assert "factures" not in report.created
    assert Invoice.objects.count() == count + 1
    issued_again = Invoice.objects.get(pk=issued.pk)
    assert (issued_again.version, issued_again.number) == (issued.version, issued.number)
    assert list(Invoice.objects.filter(consultation=free)) == [users_invoice]

    # A later reference day bills the day's visits left out, never the user's one.
    later = run_seed(demo_password, date(2026, 12, 8))

    assert later.created.get("factures", 0) > 0
    assert list(Invoice.objects.filter(consultation=free)) == [users_invoice]

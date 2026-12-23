"""Global search of the Ctrl+K palette (EF-69, T-54): sections by role, administrative data
only, never a clinical result."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from billing import services as billing
from billing.models import Invoice
from consultations.tests.factories import ConsultationFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory
from records.tests.factories import AllergyFactory, AntecedentFactory
from scheduling.models import AppointmentStatus
from scheduling.tests.factories import AppointmentFactory
from settings_app.tests.factories import ActFactory

pytestmark = pytest.mark.django_db

URL = "/api/search"
PATIENT_KEYS = {"id", "file_number", "first_name", "last_name", "birth_date"}
REF_KEYS = {"id", "file_number", "first_name", "last_name"}
APPOINTMENT_KEYS = {
    "id",
    "start",
    "end",
    "status",
    "status_label",
    "doctor",
    "doctor_name",
    "patient",
}
INVOICE_KEYS = {"id", "number", "status", "status_label", "total", "patient"}


def _search(user: User, q: str) -> dict:
    api = APIClient()
    api.force_authenticate(user)
    response = api.get(URL, {"q": q})
    assert response.status_code == 200, response.content
    return response.json()


def _user(role: Role) -> User:
    return UserFactory.create(role=role)


def _issued_invoice(actor: User, patient: Patient) -> Invoice:
    invoice = billing.create_draft(
        actor, patient, lines=[{"act": ActFactory.create(price=Decimal("250.00"))}]
    )
    return billing.issue(actor, invoice, invoice.version)


@pytest.fixture
def secretary() -> User:
    return _user(Role.SECRETAIRE)


@pytest.fixture
def patient(secretary: User) -> Patient:
    """A patient with an appointment, an invoice and a clinical record."""
    patient = PatientFactory.create(last_name="Berrada", first_name="Salma")
    AppointmentFactory.create(patient=patient, start=timezone.now() + timedelta(days=2))
    _issued_invoice(secretary, patient)
    AllergyFactory.create(patient=patient, substance="Pénicilline")
    AntecedentFactory.create(patient=patient, label="Diabète de type 2")
    ConsultationFactory.create(patient=patient)
    return patient


# --- Sections by role (cahier §3.2) ----------------------------------------------------------


def test_ef69_secretary_finds_patient_appointment_and_invoice(secretary: User, patient: Patient):
    body = _search(secretary, "berrada")

    assert set(body) == {"patients", "appointments", "invoices"}
    assert [row["id"] for row in body["patients"]] == [str(patient.id)]
    assert [row["patient"]["id"] for row in body["appointments"]] == [str(patient.id)]
    assert [row["patient"]["id"] for row in body["invoices"]] == [str(patient.id)]


def test_ef69_doctor_gets_the_same_sections(patient: Patient):
    body = _search(_user(Role.MEDECIN), "Salma Berrada")

    assert set(body) == {"patients", "appointments", "invoices"}
    assert len(body["patients"]) == 1


def test_ef69_responsable_gets_no_patient_section(patient: Patient):
    """D-10: no patient list for the Responsable; agenda and billing are readable."""
    body = _search(_user(Role.RESPONSABLE), "berrada")

    assert set(body) == {"appointments", "invoices"}
    assert len(body["appointments"]) == 1
    assert len(body["invoices"]) == 1


def test_ef69_admin_gets_no_data_section(patient: Patient):
    body = _search(_user(Role.ADMIN), "berrada")

    assert body == {}


# --- Never a clinical result -------------------------------------------------------------------


def test_ef69_secretary_never_gets_clinical_results(secretary: User, patient: Patient):
    # A term that only appears in the clinical record finds nothing.
    for clinical_term in ("Pénicilline", "penicilline", "Diabète"):
        body = _search(secretary, clinical_term)
        assert body == {"patients": [], "appointments": [], "invoices": []}

    # A match carries administrative fields only: the clinical ones are absent.
    body = _search(secretary, "berrada")
    assert set(body["patients"][0]) == PATIENT_KEYS
    assert set(body["appointments"][0]) == APPOINTMENT_KEYS
    assert set(body["appointments"][0]["patient"]) == REF_KEYS
    assert set(body["invoices"][0]) == INVOICE_KEYS
    assert set(body["invoices"][0]["patient"]) == REF_KEYS
    text = str(body).lower()
    for clinical in ("pénicilline", "diabète", "allerg", "antecedent", "consultation"):
        assert clinical not in text


@pytest.mark.parametrize("role", list(Role))
def test_ef69_no_role_gets_a_clinical_section(role: Role, patient: Patient):
    body = _search(_user(role), "berrada")

    assert set(body) <= {"patients", "appointments", "invoices"}


def test_d10_responsable_cannot_find_by_phone_or_cin(secretary: User):
    """D-10: no contact data for the Responsable, so no matching on it either: a phone or a
    CIN must not reveal a patient's appointments or invoices (nor rebuild them digit by digit)."""
    # Fixed file number: the factory's sequence may give one containing « 0698 », which the
    # Responsable may search.
    patient = PatientFactory.create(
        last_name="Kettani", phone="0698765432", cin="BK123456", file_number="P-1999-00001"
    )
    AppointmentFactory.create(patient=patient, start=timezone.now() + timedelta(days=1))
    _issued_invoice(secretary, patient)
    manager = _user(Role.RESPONSABLE)

    for q in ("0698765432", "06 98 76 54 32", "0698", "BK123456", "kettani 0698"):
        assert _search(manager, q) == {"appointments": [], "invoices": []}, q

    # Name and file number still work.
    assert len(_search(manager, "kettani")["appointments"]) == 1
    assert len(_search(manager, patient.file_number)["invoices"]) == 1
    # The secretary (patients.view) keeps the phone search of EF-14.
    assert len(_search(secretary, "0698765432")["appointments"]) == 1


# --- Matching ------------------------------------------------------------------------------------


def test_ef69_finds_patient_by_file_number_and_phone(secretary: User):
    patient = PatientFactory.create(phone="0698765432")

    assert [row["id"] for row in _search(secretary, patient.file_number)["patients"]] == [
        str(patient.id)
    ]
    assert [row["id"] for row in _search(secretary, "06 98 76 54 32")["patients"]] == [
        str(patient.id)
    ]


def test_ef69_finds_invoice_by_number(secretary: User):
    invoice = _issued_invoice(secretary, PatientFactory.create())
    assert invoice.number is not None

    found = _search(secretary, invoice.number.lower())["invoices"]

    assert [row["id"] for row in found] == [str(invoice.id)]
    assert found[0]["number"] == invoice.number
    assert found[0]["total"] == "250.00"
    assert found[0]["status_label"] == "Émise"


def test_ef69_hides_archived_patients_and_archived_drafts(secretary: User):
    PatientFactory.create(last_name="Ziani", status=PatientStatus.ARCHIVED)
    other = PatientFactory.create(last_name="Zemmouri")
    draft = billing.create_draft(
        secretary, other, lines=[{"act": ActFactory.create(price=Decimal("100.00"))}]
    )
    Invoice.objects.filter(pk=draft.pk).update(is_archived=True)

    assert _search(secretary, "ziani")["patients"] == []
    assert _search(secretary, "zemmouri")["invoices"] == []


def test_ef69_upcoming_appointments_come_first(secretary: User):
    patient = PatientFactory.create(last_name="Tazi")
    now = timezone.now()
    past = AppointmentFactory.create(
        patient=patient, start=now - timedelta(days=3), status=AppointmentStatus.DONE
    )
    later = AppointmentFactory.create(patient=patient, start=now + timedelta(days=9))
    soon = AppointmentFactory.create(patient=patient, start=now + timedelta(days=1))

    found = _search(secretary, "tazi")["appointments"]

    assert [row["id"] for row in found] == [str(soon.id), str(later.id), str(past.id)]
    assert found[2]["status_label"] == "Terminé"


def test_ef69_at_most_five_results_per_section(secretary: User):
    for _ in range(7):
        PatientFactory.create(last_name="Alami")

    assert len(_search(secretary, "alami")["patients"]) == 5


# --- Validation and access -----------------------------------------------------------------------


@pytest.mark.parametrize("q", ["", "a", " b ", "x" * 101])
def test_ef69_rejects_too_short_or_too_long_queries(secretary: User, q: str):
    api = APIClient()
    api.force_authenticate(secretary)

    response = api.get(URL, {"q": q})

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert "q" in response.json()["fields"]


def test_ef69_search_requires_authentication():
    assert APIClient().get(URL, {"q": "berrada"}).status_code == 401


def test_d19_search_refused_while_a_password_change_is_forced():
    user = UserFactory.create(role=Role.SECRETAIRE, must_change_password=True)
    api = APIClient()
    api.force_authenticate(user)

    response = api.get(URL, {"q": "berrada"})

    assert response.status_code == 403
    assert response.json()["code"] == "password_change_required"

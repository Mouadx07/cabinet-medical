"""One core journey per role (T-47, D-56): each role signs in through the login form, sees its
own apps and no other one, does its daily work, and is refused another role's app.

CA-01 (each role sees only its space, cahier §3.2), CA-04 (consultation and prescription stay
drafts until validated, then are immutable), CA-05 (an AI output stays an editable draft),
ENF-19 (the login with the keyboard only; focus visible). The secretary books through the
updated Agenda (« Nouveau rendez-vous », 5 Dec 2026). The AI answer is mocked in the browser,
as in test_consultation (the real outage is test_ai_resilience). Fictitious data only: one new
doctor and three new patients per run.
"""

import json
import re
import secrets
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date

import pytest
from pages import (
    PRESCRIPTION,
    WORKSPACE,
    AgendaPage,
    ConsultationPage,
    Launcher,
    LoginPage,
    PrescriptionPage,
    UsersPage,
    WaitingRoomPage,
)
from playwright.sync_api import Browser, Page, Route, expect

from conftest import (
    Account,
    _staff_account,
    new_context,
    random_password,
    record_console_errors,
    run_backend_script,
    unique_email,
)

#: The journey doctor's patients: A is booked by the secretary on an open day (from J+7),
#: B is expected today (the secretary marks the arrival), C has arrived (the doctor calls).
#: Today's appointments are written directly: they lie in the past of the day, which booking
#: refuses (RG-10). An unseeded database (CI) gets the demo seed's opening hours.
_SETUP = """
import json, os
from datetime import datetime, time, timedelta
from django.utils import timezone
from accounts.models import User
from common.seed_data import OPENING_HOURS
from patients.services import create_patient
from scheduling.models import Appointment
from settings_app.availability import open_intervals
from settings_app.models import AppointmentType, OpeningHours
from settings_app.services import update_week, week

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
if not OpeningHours.objects.filter(is_open=True).exists():
    update_week(doctor, [
        {'weekday': row.weekday, 'version': row.version, 'is_open': row.weekday in OPENING_HOURS,
         **dict(zip(('start', 'end', 'break_start', 'break_end'),
                    OPENING_HOURS.get(row.weekday, (None,) * 4)))}
        for row in week()
    ])
kind = AppointmentType.objects.filter(is_active=True, default_duration__lte=30)
kind = kind.order_by('label').first()
tag = os.environ['E2E_TAG']
patients = [
    create_patient(doctor, last_name=f'Parcours{tag}{letter}', first_name='Test', sex='F',
                   birth_date='1986-09-02', phone='0661234567', duplicate_justification='e2e')
    for letter in 'ABC'
]
day = timezone.localdate() + timedelta(days=7)
while not open_intervals(doctor.id, day)[0]:
    day += timedelta(days=1)
start = open_intervals(doctor.id, day)[0][0][0]
now = timezone.localtime()
midnight = timezone.make_aware(datetime.combine(now.date(), time()))
base = max(midnight, now - timedelta(hours=2))
base = base.replace(minute=base.minute - base.minute % 5, second=0, microsecond=0)
for index, (patient, status) in enumerate(zip(patients[1:], ['confirmed', 'arrived'])):
    begin = base + timedelta(minutes=20 * index)
    Appointment.objects.create(
        patient=patient, doctor=doctor, type=kind, start=begin,
        end=begin + timedelta(minutes=15), status=status, created_by=doctor,
        arrived_at=now - timedelta(minutes=5) if status == 'arrived' else None,
    )
print(json.dumps({
    'doctor_id': str(doctor.id),
    'type_option': f'{kind.label} ({kind.default_duration} min)',
    'patients': [f'{p.first_name} {p.last_name}' for p in patients],
    'last_names': [p.last_name for p in patients],
    'day': day.isoformat(),
    'time': timezone.localtime(start).strftime('%H:%M'),
}))
"""

AI_ROUTE = "**/api/consultations/*/ai/soap-draft"

#: The mocked answer of Django after the ai-service (IA-F1, cahier §7.3).
SOAP_DRAFT = {
    "draft": {
        "subjectif": "Toux sèche depuis trois jours, sans fièvre.",
        "objectif": {
            "constantes": {
                "ta_systolique": 120,
                "ta_diastolique": 80,
                "temperature": None,
                "fc": 72,
                "poids": None,
                "spo2": None,
            },
            "examen": "Auscultation pulmonaire normale.",
        },
        "analyse": "Probable bronchite virale.",
        "plan": "Traitement symptomatique, revoir si fièvre.",
        "informations_manquantes": ["Température"],
        "avertissements": [],
    },
    "model": "qwen2.5:7b",
    "prompt_version": "soap_v1",
}

#: CA-01: the apps of each role (frontend APP_ROLES, cahier §3.2, D-02, D-10).
SECRETARY_APPS = ("Patients", "Agenda", "Salle d’attente", "Facturation", "Tableaux de bord")
DOCTOR_APPS = (
    "Patients",
    "Agenda",
    "Salle d’attente",
    "Consultations",
    "Ordonnances",
    "Facturation",
    "Tableaux de bord",
)
MANAGER_APPS = ("Agenda", "Facturation", "Tableaux de bord", "Journal d’audit", "Paramètres")
ADMIN_APPS = ("Tableaux de bord", "Journal d’audit", "Utilisateurs")


@dataclass(frozen=True)
class Journey:
    doctor: Account
    doctor_id: str
    type_option: str
    patients: list[str]
    last_names: list[str]
    day: str
    time: str


@pytest.fixture(scope="module")
def journey() -> Journey:
    doctor = _staff_account("MEDECIN", "Omar", f"Parcours{secrets.token_hex(2)}")
    data = run_backend_script(
        _SETUP, {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    )
    return Journey(doctor=doctor, **data)


@pytest.fixture
def fresh_page(browser: Browser, console_errors: list[str]) -> Iterator[Page]:
    """A new, signed-out context: each journey starts at the login form."""
    context = new_context(browser)
    page = context.new_page()
    record_console_errors(page, console_errors)
    yield page
    context.close()


def sign_in(page: Page, account: Account) -> None:
    """The login with the keyboard only (ENF-19); a 429 of the login throttle (10/min per IP,
    ENF-05) is waited out once, as in conftest.sign_in."""
    for attempt in range(2):
        with page.expect_response(
            lambda response: (
                response.url.endswith("/api/auth/login") and response.request.method == "POST"
            )
        ) as login:
            try:
                LoginPage(page).sign_in_with_keyboard(account)
                return
            except AssertionError:
                if attempt == 1 or login.value.status != 429:
                    raise
        page.wait_for_timeout((int(login.value.headers.get("retry-after", "60")) + 1) * 1000)


def test_ca01_enf19_secretary_books_and_marks_an_arrival(
    fresh_page: Page, journey: Journey, secretary_account: Account, console_errors: list[str]
):
    page = fresh_page
    sign_in(page, secretary_account)
    launcher = Launcher(page)
    launcher.expect_exactly(SECRETARY_APPS)

    # ENF-19: Tab reaches the Patients tile with a visible focus ring; Enter opens it.
    for _ in range(20):
        page.keyboard.press("Tab")
        if page.evaluate("() => document.activeElement?.getAttribute('href') === '/apps/patients'"):
            break
    else:
        pytest.fail("La tuile Patients n’est pas atteinte au clavier.")
    # The ring is drawn around the tile's icon (launcher design, D-42).
    ring = page.evaluate("() => getComputedStyle(document.activeElement.firstElementChild).outline")
    assert "solid" in ring
    page.keyboard.press("Enter")
    expect(page).to_have_url(re.compile(r"/apps/patients$"))

    # Agenda: booking through the « Nouveau rendez-vous » window (EF-26).
    launcher.open().go("Agenda", re.compile(r"/apps/agenda"))
    agenda = AgendaPage(page)
    agenda.open(journey.doctor_id, journey.day)
    agenda.book(
        last_name=journey.last_names[0],
        doctor_id=journey.doctor_id,
        type_option=journey.type_option,
        time=journey.time,
    )
    day_label = date.fromisoformat(journey.day).strftime("%d/%m/%Y")
    expect(
        page.get_by_text(
            f"Rendez-vous de {journey.patients[0]} enregistré le {day_label} à {journey.time}."
        )
    ).to_be_visible()
    expect(agenda.item(journey.patients[0])).to_have_count(1)

    # Waiting room: the patient expected today arrives (EF-31).
    room = WaitingRoomPage(page)
    room.open(journey.doctor_id)
    room.mark_arrived(journey.patients[1])

    # CA-01: no clinical app for the secretary.
    launcher.expect_forbidden("/apps/consultations")
    assert console_errors == []


def test_ca01_ca04_ca05_doctor_consults_with_an_ai_draft_prescribes_and_finalizes(
    fresh_page: Page, journey: Journey, console_errors: list[str]
):
    page = fresh_page
    sign_in(page, journey.doctor)
    launcher = Launcher(page)
    launcher.expect_exactly(DOCTOR_APPS)

    # Waiting room: « Appeler » opens the consultation (EF-31, EF-33).
    patient = journey.patients[2]
    launcher.go("Salle d’attente", re.compile(r"/apps/waiting-room"))
    room = WaitingRoomPage(page)
    room.open(journey.doctor_id)
    room.call(patient)
    workspace = page.url
    consultation = ConsultationPage(page)
    expect(page.get_by_test_id("patient-heading")).to_contain_text(patient)
    consultation.expect_draft()

    # CA-05: the AI draft is accepted, then edited by the doctor; it stays a draft.
    def answer(route: Route) -> None:
        route.fulfill(status=200, content_type="application/json", body=json.dumps(SOAP_DRAFT))

    page.route(AI_ROUTE, answer)
    page.get_by_label("Motif", exact=True).fill("Toux")
    page.get_by_label("Anamnèse", exact=True).fill("toux seche 3 j")
    consultation.generate_draft()
    expect(consultation.assistant.get_by_test_id("ai-draft-badge")).to_have_text("Brouillon IA")
    consultation.assistant.get_by_test_id("ai-accept-subjectif").click()
    anamnesis = page.get_by_label("Anamnèse", exact=True)
    expect(anamnesis).to_have_value(SOAP_DRAFT["draft"]["subjectif"])
    expect(anamnesis).to_be_editable()
    edited = f"{SOAP_DRAFT['draft']['subjectif']} Pas de contage."
    anamnesis.fill(edited)
    consultation.wait_for_autosave()
    consultation.expect_draft()
    page.unroute(AI_ROUTE)

    # CA-04: the prescription is a draft until validated, then locked (RG-17).
    page.get_by_role("button", name="Prescrire").click()
    expect(page).to_have_url(PRESCRIPTION)
    expect(page.get_by_test_id("prescription-title")).to_have_text("Ordonnance brouillon")
    prescription = PrescriptionPage(page)
    prescription.add_line("parac", "Paracétamol 1 g", "1 comprimé 3 fois par jour", "5")
    prescription.validate(patient)
    expect(page.get_by_test_id("lines-list")).to_contain_text("Paracétamol 1 g")
    expect(page.get_by_role("button", name="Ajouter une ligne")).to_have_count(0)
    expect(page.get_by_test_id("line-posology")).to_have_count(0)

    # CA-04: the consultation is finalized, then read-only, even after a reload (RG-16).
    page.goto(workspace)
    expect(page).to_have_url(WORKSPACE)
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(edited)
    consultation.finalize(patient)
    page.reload()
    for label in ("Motif", "Anamnèse"):
        expect(page.get_by_label(label, exact=True)).not_to_be_editable()
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(edited)
    expect(page.get_by_role("button", name="Finaliser", exact=True)).to_have_count(0)

    # CA-01: no administration app for the doctor.
    launcher.expect_forbidden("/apps/users")
    assert console_errors == []


def test_ca01_manager_reads_dashboards_audit_and_settings(
    fresh_page: Page, manager_account: Account, console_errors: list[str]
):
    page = fresh_page
    sign_in(page, manager_account)
    launcher = Launcher(page)
    launcher.expect_exactly(MANAGER_APPS)

    launcher.go("Tableaux de bord", re.compile(r"/apps/dashboards"))
    expect(page.get_by_role("heading", name="Pilotage du cabinet")).to_be_visible()
    expect(page.get_by_test_id("kpi-card")).to_have_count(8)

    launcher.open().go("Journal d’audit", re.compile(r"/apps/audit"))
    table = page.get_by_role("table", name="Événements du journal d’audit")
    expect(table.get_by_role("row").filter(has_text="Connexion réussie").first).to_be_visible()
    expect(page.get_by_test_id("audit-read-only")).to_be_visible()

    launcher.open().go("Paramètres", re.compile(r"/apps/settings"))
    page.get_by_role("link", name="Horaires").click()
    expect(page).to_have_url(re.compile(r"/apps/settings/horaires$"))

    # CA-01 / D-10: no patient list for the Responsable.
    launcher.expect_forbidden("/apps/patients")
    assert console_errors == []


def test_ca01_admin_creates_an_account_and_checks_the_system(
    fresh_page: Page, admin_account: Account, console_errors: list[str]
):
    page = fresh_page
    sign_in(page, admin_account)
    launcher = Launcher(page)
    launcher.expect_exactly(ADMIN_APPS)

    launcher.go("Utilisateurs", re.compile(r"/apps/users$"))
    UsersPage(page).create(
        last_name="Berrada",
        first_name="Leila",
        email=unique_email("secretaire"),
        roles=["Secrétaire"],
        password=random_password(),
    )
    expect(page.get_by_test_id("user-role")).to_contain_text("Secrétaire")

    launcher.open().go("Tableaux de bord", re.compile(r"/apps/dashboards"))
    expect(page.get_by_role("heading", name="Santé du système")).to_be_visible()
    for service in ("API", "Ollama"):
        expect(page.get_by_role("table").get_by_text(service, exact=True)).to_be_visible()

    # CA-01: no clinical or patient data for the technical administrator.
    launcher.expect_forbidden("/apps/patients")
    assert console_errors == []

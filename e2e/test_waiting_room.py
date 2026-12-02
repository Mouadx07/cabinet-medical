"""Waiting room (T-28): the secretary marks a patient arrived, the doctor calls a waiting
patient and the consultation opens, the secretary closes the day.

EF-31 (board of the day, « Marquer arrivé », « Appeler » → En consultation and the
consultation opened), EF-32 (day closing: « Absent » only, D-47). The consultation itself is
created by T-30 and its workspace built by T-32: until then « consultation opens » is the
navigation to its route. Fictitious data only: one new doctor and new patients per run,
appointments of today written directly (they lie in the past of the day, which booking
refuses — RG-10).
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect
from test_users import sign_in

from conftest import (
    COMPOSE,
    REPO_ROOT,
    Account,
    _staff_account,
    new_context,
    record_console_errors,
)

#: Creates the run's patients and today's appointments of the new doctor: one confirmed and
#: started (day closing), one confirmed (arrival), one already arrived (call). Values come
#: from the environment; nothing identifying is real.
_SETUP = """
import json, os
from datetime import datetime, time, timedelta
from django.utils import timezone
from accounts.models import User
from patients.services import create_patient
from scheduling.models import Appointment
from settings_app.models import AppointmentType

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
kind = AppointmentType.objects.filter(is_active=True).order_by('label').first()
tag = os.environ['E2E_TAG']
patients = [
    create_patient(doctor, last_name=f'Salle{tag}{letter}', first_name='Test', sex='M',
                   birth_date='1979-02-03', phone='0661234567', duplicate_justification='e2e')
    for letter in 'ABC'
]
now = timezone.localtime()
midnight = timezone.make_aware(datetime.combine(now.date(), time()))
base = max(midnight, now - timedelta(hours=3))
base = base.replace(minute=base.minute - base.minute % 5, second=0, microsecond=0)
statuses = ['confirmed', 'confirmed', 'arrived']
for index, (patient, status) in enumerate(zip(patients, statuses)):
    start = base + timedelta(minutes=20 * index)
    Appointment.objects.create(
        patient=patient, doctor=doctor, type=kind, start=start,
        end=start + timedelta(minutes=15), status=status, created_by=doctor,
        arrived_at=now - timedelta(minutes=5) if status == 'arrived' else None,
    )
print(json.dumps({
    'doctor_id': str(doctor.id),
    'patients': [f'{p.first_name} {p.last_name}' for p in patients],
}))
"""


@dataclass(frozen=True)
class Room:
    doctor: Account
    doctor_id: str
    patients: list[str]

    @property
    def url(self) -> str:
        return f"/apps/waiting-room?doctor={self.doctor_id}"


@pytest.fixture(scope="module")
def room() -> Room:
    doctor = _staff_account("MEDECIN", "Karim", f"Salle{secrets.token_hex(2)}")
    env = {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    result = subprocess.run(  # noqa: S603 - fixed argv, no shell; the values are generated here
        [
            *COMPOSE,
            "exec",
            "-T",
            *[arg for name, value in env.items() for arg in ("-e", f"{name}={value}")],
            "backend",
            "python",
            "manage.py",
            "shell",
            "-c",
            _SETUP,
        ],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(result.stdout.strip().splitlines()[-1])
    return Room(doctor=doctor, doctor_id=data["doctor_id"], patients=data["patients"])


def _signed_in(browser: Browser, account: Account) -> Iterator[BrowserContext]:
    context = new_context(browser)
    first = context.new_page()
    sign_in(first, account)
    expect(first).to_have_url(re.compile(r"/$"))
    first.close()
    yield context
    context.close()


@pytest.fixture(scope="module")
def secretary_context(browser: Browser, secretary_account: Account) -> Iterator[BrowserContext]:
    """Signed in once per module: the login is limited per IP (10/min)."""
    yield from _signed_in(browser, secretary_account)


@pytest.fixture(scope="module")
def doctor_context(browser: Browser, room: Room) -> Iterator[BrowserContext]:
    yield from _signed_in(browser, room.doctor)


def _page(context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    page = context.new_page()
    record_console_errors(page, console_errors)
    yield page
    page.close()


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from _page(secretary_context, console_errors)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from _page(doctor_context, console_errors)


def card(page: Page, column: str, name: str):
    return page.locator(f'[data-column="{column}"] [data-card-id]').filter(has_text=name)


def open_room(page: Page, room: Room) -> None:
    page.goto(room.url)
    expect(page.get_by_role("heading", name="Salle d’attente", level=1)).to_be_visible()
    expect(page.get_by_test_id("kanban-board")).to_be_visible()
    expect(page.get_by_test_id("freshness")).to_contain_text("Mis à jour il y a")


def test_ef31_secretary_marks_arrival(secretary_page: Page, room: Room, console_errors: list[str]):
    page = secretary_page
    open_room(page, room)
    name = room.patients[1]
    waiting = card(page, "confirmed", name)
    expect(waiting).to_have_count(1)
    waiting.get_by_role("button", name="Marquer arrivé").click()

    expect(page.get_by_role("alert").get_by_text(f"Arrivée de {name} enregistrée.")).to_be_visible()
    arrived = card(page, "arrived", name)
    expect(arrived).to_have_count(1)
    expect(arrived.get_by_test_id("card-status")).to_contain_text("min")
    expect(card(page, "confirmed", name)).to_have_count(0)
    assert console_errors == []


def test_ef31_doctor_calls_and_consultation_opens(
    doctor_page: Page, room: Room, console_errors: list[str]
):
    page = doctor_page
    open_room(page, room)
    name = room.patients[2]
    card(page, "arrived", name).get_by_role("button", name="Appeler").click()

    expect(page).to_have_url(
        re.compile(r"/apps/consultations/nouvelle\?rendez-vous=[0-9a-f-]{36}$")
    )
    expect(page.get_by_test_id("app-name")).to_have_text("Consultations")

    # Back on the board, the patient is « En consultation » with a way back to it.
    open_room(page, room)
    in_consultation = card(page, "in_consultation", name)
    expect(in_consultation).to_have_count(1)
    expect(in_consultation.get_by_role("link", name="Ouvrir la consultation")).to_be_visible()
    assert console_errors == []


def test_ef32_day_closing_marks_absent(secretary_page: Page, room: Room, console_errors: list[str]):
    page = secretary_page
    page.goto(f"/apps/waiting-room/cloture?doctor={room.doctor_id}")
    expect(page.get_by_role("heading", name="Clôture de journée", level=1)).to_be_visible()
    name = room.patients[0]
    row = page.get_by_test_id("closing-list").get_by_role("row").filter(has_text=name)
    expect(row).to_have_count(1)
    row.get_by_role("checkbox").check()
    page.get_by_test_id("bulk-action").click()

    dialog = page.get_by_role("alertdialog")
    expect(dialog).to_contain_text("Marquer 1 rendez-vous absent ?")
    expect(dialog).to_contain_text(name)
    dialog.get_by_test_id("confirm-absent").click()

    expect(page.get_by_role("alert").get_by_text("1 rendez-vous marqué absent.")).to_be_visible()
    expect(page.get_by_test_id("closing-list").get_by_text(name)).to_have_count(0)
    # Absent leaves the board (RG-13).
    open_room(page, room)
    expect(page.locator("[data-card-id]").filter(has_text=name)).to_have_count(0)
    assert console_errors == []

"""Agenda (T-27): a secretary books with « Nouveau rendez-vous », moves an appointment by
drag and undoes it, gets the 3 next free slots on a conflict, and cancels with a required
reason.

EF-25 (calendar of a doctor), EF-26 (booking from the window), EF-27 (409 with 3 proposed
slots), EF-28 (drag, « Annuler l’action » for 5 s), EF-29 (cancel with a reason, slot
freed), EF-30 (status history). Fictitious data only: one new doctor and new patients per
run, each test on its own open day (from the clinic's real opening hours), so the tests
do not depend on each other nor on the seed.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date

import pytest
from playwright.sync_api import BrowserContext, Locator, Page, expect

from conftest import COMPOSE, REPO_ROOT, _staff_account, open_page

#: Creates the run's patients, finds 4 open days (first interval ≥ 2 h, from J+7), books
#: the appointments the tests start from, and prints them as JSON. Values come from the
#: environment; nothing identifying is real. An unseeded database (CI) has every weekday
#: closed (migration 0002): the clinic then gets the demo seed's hours, through the same
#: service as the Paramètres screen. Hours already set (seed or Responsable) are kept.
_SETUP = """
import json, os
from datetime import datetime, timedelta
from django.utils import timezone
from accounts.models import User
from common.seed_data import OPENING_HOURS
from patients.services import create_patient
from scheduling.services import create_appointment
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
kinds = AppointmentType.objects.filter(is_active=True, default_duration__lte=30)
kind = kinds.order_by('label').first()
tag = os.environ['E2E_TAG']
patients = [
    create_patient(doctor, last_name=f'Agenda{tag}{letter}', first_name='Test', sex='F',
                   birth_date='1985-04-12', phone='0661234567', duplicate_justification='e2e')
    for letter in 'ABCD'
]
days, day = [], timezone.localdate() + timedelta(days=7)
while len(days) < 4 and day < timezone.localdate() + timedelta(days=90):
    intervals, _ = open_intervals(doctor.id, day)
    if intervals and intervals[0][1] - intervals[0][0] >= timedelta(hours=2):
        days.append((day, intervals[0][0]))
    day += timedelta(days=1)
assert len(days) == 4, 'no open days'

def book(patient, start):
    return create_appointment(doctor, patient=patient, doctor=doctor, type=kind, start=start)

# Test 2 (drag) and 4 (cancel) start from a booked appointment; test 3 from a taken slot.
book(patients[1], days[1][1])
book(patients[2], days[2][1])
book(patients[3], days[3][1])
print(json.dumps({
    'doctor_id': str(doctor.id),
    'type': kind.label,
    'duration': kind.default_duration,
    'patients': [f'{p.first_name} {p.last_name}' for p in patients],
    'last_names': [p.last_name for p in patients],
    'days': [[d.isoformat(), timezone.localtime(s).strftime('%H:%M')] for d, s in days],
}))
"""


@dataclass(frozen=True)
class Agenda:
    doctor_id: str
    type: str
    duration: int
    patients: list[str]
    last_names: list[str]
    days: list[list[str]]

    @property
    def type_option(self) -> str:
        return f"{self.type} ({self.duration} min)"

    def url(self, index: int, mode: str = "week") -> str:
        return f"/apps/agenda?mode={mode}&date={self.days[index][0]}&doctor={self.doctor_id}"


@pytest.fixture(scope="module")
def agenda() -> Agenda:
    doctor = _staff_account("MEDECIN", "Karim", f"Agenda{secrets.token_hex(2)}")
    env = {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    try:
        result = subprocess.run(  # noqa: S603 - fixed argv, no shell; values generated here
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
    except subprocess.CalledProcessError as exc:
        # The traceback of the setup script is in the container's stderr: show it.
        print(exc.stderr)
        raise
    return Agenda(**json.loads(result.stdout.strip().splitlines()[-1]))


def day_label(iso: str) -> str:
    return date.fromisoformat(iso).strftime("%d/%m/%Y")


def shift(time: str, minutes: int) -> str:
    hours, mins = map(int, time.split(":"))
    total = hours * 60 + mins + minutes
    return f"{total // 60:02d}:{total % 60:02d}"


@pytest.fixture
def page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    """A new tab of the signed-in secretary for each test (replaces the conftest one)."""
    yield from open_page(secretary_context, console_errors)


def open_agenda(page: Page, agenda: Agenda, index: int, mode: str = "week") -> None:
    page.goto(agenda.url(index, mode))
    expect(page.get_by_test_id("calendar-title")).to_be_visible()
    expect(page.get_by_test_id("calendar-skeleton")).to_have_count(0)


def item(page: Page, name: str) -> Locator:
    return page.locator(f'[data-testid="calendar-item"][aria-label^="{name},"]')


def slot_point(page: Page, day: str, time: str) -> tuple[float, float]:
    """A point at the top of the `time` row of the `day` column (drag targets)."""
    column = page.locator(f'td.fc-timegrid-col[data-date="{day}"]').bounding_box()
    row = page.locator(f'td.fc-timegrid-slot-lane[data-time="{time}:00"]').bounding_box()
    assert column and row
    return column["x"] + column["width"] / 2, row["y"] + 3


def test_ef26_secretary_creates_appointment_from_the_new_window(
    page: Page, agenda: Agenda, console_errors: list[str]
):
    day, start = agenda.days[0]
    # Day view: this doctor has nothing booked that day yet.
    open_agenda(page, agenda, 0, "day")
    expect(page.get_by_test_id("calendar-empty")).to_be_visible()
    # The grid starts at the opening hour: nothing is drawn before it.
    expect(page.locator("td.fc-timegrid-slot-lane").first).to_have_attribute(
        "data-time", f"{start[:2]}:00:00"
    )
    # A click in the grid books nothing: no form opens.
    page.mouse.click(*slot_point(page, day, start))
    expect(page.get_by_test_id("appointment-form")).to_have_count(0)

    page.get_by_test_id("new").click()
    form = page.get_by_test_id("appointment-form")
    expect(form.get_by_label("Date")).to_have_value(day)
    form.get_by_test_id("patient-search").fill(agenda.last_names[0])
    form.get_by_test_id("patient-result").first.click()
    form.get_by_label("Médecin").select_option(agenda.doctor_id)
    form.get_by_label("Type").select_option(label=agenda.type_option)
    form.get_by_label("Heure").fill(start)
    form.get_by_test_id("form-submit").click()

    expect(
        page.get_by_text(
            f"Rendez-vous de {agenda.patients[0]} enregistré le {day_label(day)} à {start}."
        )
    ).to_be_visible()
    expect(form).to_have_count(0)
    expect(item(page, agenda.patients[0])).to_have_count(1)
    assert console_errors == []


def test_ef28_move_by_drag_then_undo(page: Page, agenda: Agenda, console_errors: list[str]):
    day, start = agenda.days[1]
    name = agenda.patients[1]
    open_agenda(page, agenda, 1)
    event = item(page, name)
    expect(event).to_be_visible()
    expect(event).to_have_attribute("aria-label", re.compile(f"de {start} à"))
    # FullCalendar follows the centre of the grabbed event: grab it there and move it down
    # by the distance between its start row and the row one hour later.
    box = event.bounding_box()
    assert box
    _, here = slot_point(page, day, start)
    _, there = slot_point(page, day, shift(start, 60))
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x, y + 12, steps=4)
    page.mouse.move(x, y + there - here, steps=8)
    page.mouse.up()

    moved = shift(start, 60)
    short_day = day_label(day)[:5]
    expect(
        page.get_by_text(f"Rendez-vous de {name} déplacé au {short_day} à {moved}.")
    ).to_be_visible()
    expect(event).to_have_attribute("aria-label", re.compile(f"de {moved} à"))

    page.get_by_test_id("undo-action").click()
    expect(page.get_by_text(f"Modification du rendez-vous de {name} annulée.")).to_be_visible()
    expect(event).to_have_attribute("aria-label", re.compile(f"de {start} à"))
    assert console_errors == []


def test_ef27_conflict_shows_three_proposed_slots(
    page: Page, agenda: Agenda, console_errors: list[str]
):
    day, start = agenda.days[2]
    open_agenda(page, agenda, 2)
    page.get_by_test_id("new").click()
    form = page.get_by_test_id("appointment-form")
    form.get_by_test_id("patient-search").fill(agenda.last_names[0])
    form.get_by_test_id("patient-result").first.click()
    form.get_by_label("Médecin").select_option(agenda.doctor_id)
    form.get_by_label("Type").select_option(label=agenda.type_option)
    form.get_by_label("Date").fill(day)
    form.get_by_label("Heure").fill(start)
    form.get_by_test_id("form-submit").click()

    banner = form.get_by_test_id("form-banner")
    expect(banner).to_be_visible()
    suggestions = banner.get_by_test_id("suggestion")
    expect(suggestions).to_have_count(3)
    first = shift(start, agenda.duration)
    expect(suggestions.first).to_have_text(f"{day_label(day)} à {first}")

    suggestions.first.click()
    expect(form.get_by_label("Heure")).to_have_value(first)
    expect(form.get_by_test_id("form-submit")).to_be_focused()
    form.get_by_test_id("form-submit").click()
    expect(
        page.get_by_text(
            f"Rendez-vous de {agenda.patients[0]} enregistré le {day_label(day)} à {first}."
        )
    ).to_be_visible()
    # Chromium logs the expected 409 of the refused slot; nothing else may fail.
    assert [error for error in console_errors if "status of 409" not in error] == []


def test_ef29_ef30_cancel_requires_reason_frees_slot_and_history_shows_it(
    page: Page, agenda: Agenda, console_errors: list[str]
):
    day, start = agenda.days[3]
    name = agenda.patients[3]
    open_agenda(page, agenda, 3)
    item(page, name).click()

    detail = page.get_by_test_id("appointment-detail")
    expect(detail.get_by_test_id("detail-patient")).to_contain_text(name)
    expect(page.get_by_test_id("history-line").first).to_contain_text("Rendez-vous pris · Planifié")

    page.get_by_test_id("detail-cancel").click()
    expect(
        page.get_by_role(
            "heading", name=f"Annuler le rendez-vous de {name} du {day_label(day)} à {start} ?"
        )
    ).to_be_visible()
    page.get_by_test_id("cancel-submit").click()
    reason = page.get_by_label("Motif d’annulation")
    expect(reason).to_be_focused()
    expect(reason).to_have_attribute("aria-invalid", "true")

    reason.fill("La patiente reporte son rendez-vous.")
    page.get_by_test_id("cancel-submit").click()
    expect(
        page.get_by_text(f"Rendez-vous de {name} annulé : le créneau est libéré.")
    ).to_be_visible()
    # Cancelled appointments are hidden by default: the slot is free again.
    expect(item(page, name)).to_have_count(0)

    # EF-30: the cancelled appointment keeps its history.
    page.get_by_test_id("options-toggle").click()
    page.get_by_test_id("options-panel").get_by_label("Annulé", exact=True).check()
    page.keyboard.press("Escape")
    item(page, name).click()
    expect(page.get_by_test_id("history-line").last).to_contain_text("Planifié → Annulé")
    expect(page.get_by_test_id("detail-cancel-reason")).to_have_text(
        "La patiente reporte son rendez-vous."
    )
    assert console_errors == []

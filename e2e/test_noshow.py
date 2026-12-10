"""No-show forecast on the agenda (T-63): the secretary sees the risk badge of a Planifié
appointment, reaches its tooltip with the keyboard, and the screen passes axe-core at 768 and
1440 px, light and dark.

EF-74 / D-65: a forecast only, shown with its factors; nothing is cancelled. CA-12 / ENF-18:
0 serious or critical axe violation, the tooltip open. Fictitious data only: a new doctor and a
new patient per run. A model is published for the run only if none is (trained on the demo
seed rows of a fixed day, D-49), and removed afterwards: a model of the stack is never touched.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from a11y import assert_no_horizontal_overflow, blocking_violations, install_axe, wait_until_settled
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import (
    COMPOSE,
    REPO_ROOT,
    Account,
    _staff_account,
    new_context,
    record_console_errors,
    sign_in,
)

#: Publishes a model when the stack has none (CI): trained on the seed rows of SEED_TODAY
#: 2026-12-07, where the model beats the baseline (test_ef74_model_beats_baseline_on_seed).
_MODEL = """
import json
from datetime import date
from predictions import services
from predictions.tests.rows import end_of, seed_rows

trained = False
if services.load_model() is None:
    day = date(2026, 12, 7)
    result = services.train(seed_rows(day), end_of(day))
    if result.published:
        services.publish(result.bundle, result.metadata)
        trained = True
print(json.dumps({'available': services.load_model() is not None, 'trained': trained}))
"""

#: Removes the model published by `_MODEL` (only when this run published it).
_REMOVE_MODEL = """
from predictions import services
directory = services.model_dir()
metadata = services._read_metadata(directory) or {}
(directory / services.METADATA_FILE).unlink(missing_ok=True)
name = metadata.get('model_file')
if isinstance(name, str) and services.MODEL_FILE_RE.match(name):
    (directory / name).unlink(missing_ok=True)
"""

#: One patient booked (Planifié) on the doctor's first open day from tomorrow. An unseeded
#: database (CI) gets the demo seed's opening hours, as in test_agenda.
_SETUP = """
import json, os
from datetime import timedelta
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
patient = create_patient(doctor, last_name=f"Prevision{os.environ['E2E_TAG']}", first_name='Test',
                         sex='F', birth_date='1996-04-12', phone='0661234567',
                         duplicate_justification='e2e')
day = timezone.localdate() + timedelta(days=1)
while True:
    intervals, _ = open_intervals(doctor.id, day)
    if intervals and intervals[0][1] - intervals[0][0] >= timedelta(hours=1):
        break
    day += timedelta(days=1)
    assert day < timezone.localdate() + timedelta(days=60), 'no open day'
create_appointment(doctor, patient=patient, doctor=doctor, type=kind, start=intervals[0][0])
print(json.dumps({'doctor_id': str(doctor.id), 'day': day.isoformat(),
                  'patient': f'{patient.first_name} {patient.last_name}'}))
"""

VIEWPORTS = {"768": {"width": 768, "height": 1024}, "1440": {"width": 1440, "height": 900}}


def run_backend(script: str, env: dict[str, str] | None = None) -> str:
    args = [arg for name, value in (env or {}).items() for arg in ("-e", f"{name}={value}")]
    try:
        result = subprocess.run(  # noqa: S603 - fixed argv, no shell; values generated here
            [
                *COMPOSE,
                "exec",
                "-T",
                *args,
                "backend",
                "python",
                "manage.py",
                "shell",
                "-c",
                script,
            ],
            cwd=REPO_ROOT,
            check=True,
            capture_output=True,
            text=True,
        )
    except subprocess.CalledProcessError as exc:
        print(exc.stderr)
        raise
    return result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""


@dataclass(frozen=True)
class Booking:
    doctor_id: str
    day: str
    patient: str

    @property
    def url(self) -> str:
        return f"/apps/agenda?mode=day&date={self.day}&doctor={self.doctor_id}"


@pytest.fixture(scope="module")
def model() -> Iterator[None]:
    state = json.loads(run_backend(_MODEL))
    assert state["available"], "aucun modèle de prévision publié"
    yield
    if state["trained"]:
        run_backend(_REMOVE_MODEL)


@pytest.fixture(scope="module")
def booking(model: None) -> Booking:
    doctor = _staff_account("MEDECIN", "Karim", f"Prevision{secrets.token_hex(2)}")
    env = {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    return Booking(**json.loads(run_backend(_SETUP, env)))


@pytest.fixture(scope="module")
def axe_secretary(browser: Browser, secretary_account: Account) -> Iterator[BrowserContext]:
    """The secretary, signed in once, with axe-core in every page."""
    context = new_context(browser)
    install_axe(context)
    first = context.new_page()
    sign_in(first, secretary_account)
    expect(first).to_have_url(re.compile(r"/$"))
    first.close()
    yield context
    context.close()


@pytest.fixture
def page(axe_secretary: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    page = axe_secretary.new_page()
    record_console_errors(page, console_errors)
    yield page
    page.close()


def open_day(page: Page, booking: Booking) -> None:
    page.goto(booking.url)
    expect(page.get_by_test_id("calendar-title")).to_be_visible()
    wait_until_settled(page)


def test_ef74_secretary_sees_the_risk_badge_and_reaches_its_tooltip_by_keyboard(
    page: Page, booking: Booking, console_errors: list[str]
):
    open_day(page, booking)
    item = page.get_by_test_id("calendar-day-item").filter(has_text=booking.patient)
    expect(item).to_have_count(1)
    # The item's description carries the forecast as a sentence (never a colour alone).
    expect(item).to_have_accessible_description(re.compile(r"Prévision : risque d’absence"))
    risk = page.get_by_test_id("calendar-day-risk")
    badge = risk.get_by_test_id("risk-badge")
    expect(badge).to_have_text(
        re.compile(r"^\s*Prévision : risque d’absence (faible|moyen|élevé)\s*$")
    )

    # Keyboard: from the appointment, Tab reaches the badge and opens its tooltip.
    item.focus()
    page.keyboard.press("Tab")
    expect(badge).to_be_focused()
    tooltip = risk.get_by_test_id("risk-tooltip")
    expect(tooltip).to_be_visible()
    expect(tooltip).to_contain_text("Principaux facteurs")
    expect(tooltip).to_contain_text("Prévision statistique, pas un fait")
    page.keyboard.press("Escape")
    expect(tooltip).to_be_hidden()
    # A forecast only: the appointment is still Planifié and can be opened as before.
    expect(item).to_have_accessible_description(re.compile("Planifié"))
    assert console_errors == []


@pytest.mark.parametrize("dark", [False, True], ids=["light", "dark"])
@pytest.mark.parametrize("viewport", sorted(VIEWPORTS))
def test_ef74_ca12_agenda_with_the_open_tooltip_has_no_serious_axe_violation(
    page: Page, booking: Booking, console_errors: list[str], viewport: str, dark: bool
):
    page.set_viewport_size(VIEWPORTS[viewport])
    open_day(page, booking)
    if dark:
        # The dark tokens, as the « Mode sombre » toggle applies them (ThemeService).
        page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
    badge = page.get_by_test_id("calendar-day-risk").get_by_test_id("risk-badge")
    badge.focus()
    expect(page.get_by_test_id("calendar-day-risk").get_by_test_id("risk-tooltip")).to_be_visible()
    wait_until_settled(page)
    assert blocking_violations(page) == []
    assert_no_horizontal_overflow(page)
    assert console_errors == []

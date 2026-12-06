"""Accessibility of every screen (T-47): axe-core at 768 px and 1440 px.

CA-12 / ENF-18: WCAG 2.1 AA, 0 serious or critical axe-core violation on each screen of each
role (no rule disabled, no element excluded). ENF-20: no horizontal overflow at either width
(D-56: the two reference widths). EF-72 (T-55, D-06): every screen again in the dark theme,
at 1440 px (colours do not depend on the width). Fictitious data
only: one new doctor, one patient, a draft consultation, a draft prescription and a draft
invoice per run.
"""

import re
import secrets
from collections.abc import Callable, Iterator
from dataclasses import dataclass

import pytest
from a11y import (
    assert_no_horizontal_overflow,
    blocking_violations,
    install_axe,
    wait_until_settled,
)
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import (
    Account,
    _staff_account,
    new_context,
    record_console_errors,
    run_backend_script,
    sign_in,
)

#: The run's patient with a draft consultation, prescription and invoice of the new doctor.
_SETUP = """
import json, os
from decimal import Decimal
from accounts.models import User
from billing.services import create_draft
from consultations.services import create_consultation
from patients.services import create_patient
from prescriptions.services import create_prescription
from settings_app.models import Act

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
tag = os.environ['E2E_TAG']
patient = create_patient(doctor, last_name=f'Acces{tag}', first_name='Test', sex='F',
                         birth_date='1990-06-21', phone='0661234567',
                         duplicate_justification='e2e')
consultation = create_consultation(doctor, patient=patient)
prescription = create_prescription(doctor, consultation)
act = Act.objects.create(code=f'AX{tag}', label=f'Consultation accessibilite {tag}',
                         price=Decimal('250.00'), created_by=doctor)
invoice = create_draft(doctor, patient, lines=[{'act': act}])
print(json.dumps({
    'doctor_id': str(doctor.id),
    'patient_id': str(patient.id),
    'consultation_id': str(consultation.id),
    'prescription_id': str(prescription.id),
    'invoice_id': str(invoice.id),
}))
"""

VIEWPORTS = {"768": {"width": 768, "height": 1024}, "1440": {"width": 1440, "height": 900}}


@dataclass(frozen=True)
class Data:
    doctor: Account
    ids: dict[str, str]

    def url(self, template: str) -> str:
        return template.format(**self.ids)


def open_new_appointment(page: Page) -> None:
    page.get_by_test_id("new").click()
    expect(page.get_by_test_id("appointment-form")).to_be_visible()


def open_user_menu(page: Page) -> None:
    page.get_by_test_id("avatar").click()
    expect(page.get_by_test_id("identity")).to_be_visible()


def open_finalize_dialog(page: Page) -> None:
    page.get_by_role("button", name="Finaliser", exact=True).click()
    expect(page.get_by_role("alertdialog", name="Finaliser la consultation ?")).to_be_visible()


def open_palette(page: Page) -> None:
    """EF-69: the Ctrl+K palette with patient, invoice and screen results."""
    expect(page.get_by_test_id("avatar")).to_be_visible()
    page.keyboard.press("Control+k")
    page.get_by_test_id("palette-input").fill("Acces")
    expect(page.get_by_role("group", name="Patients")).to_be_visible()


def open_first_doctor(page: Page) -> None:
    page.locator("tbody tr").first.click()
    expect(page).to_have_url(re.compile(r"/apps/settings/medecins/[0-9a-f-]{36}$"))
    expect(page.get_by_test_id("doctor-heading")).to_be_visible()


@dataclass(frozen=True)
class Screen:
    role: str
    name: str
    path: str
    then: Callable[[Page], None] | None = None
    #: Where the page must land (default: `path` without its query): the screen under test
    #: is the one axe checks, never a fallback to /login, /403 or /404.
    lands: str | None = None


SCREENS = [
    Screen("anonyme", "connexion", "/login"),
    Screen("anonyme", "mot-de-passe-oublie", "/mot-de-passe-oublie"),
    Screen("anonyme", "reinitialiser-mot-de-passe", "/reinitialiser-mot-de-passe?uid=x&token=y"),
    # Secrétaire
    Screen("secretaire", "lanceur", "/"),
    Screen("secretaire", "patients", "/apps/patients"),
    Screen("secretaire", "patient-nouveau", "/apps/patients/new"),
    Screen("secretaire", "patient-fiche", "/apps/patients/{patient_id}"),
    Screen("secretaire", "patients-doublons", "/apps/patients/doublons"),
    Screen("secretaire", "patients-archives", "/apps/patients/archives"),
    Screen("secretaire", "agenda", "/apps/agenda?mode=week&doctor={doctor_id}"),
    Screen(
        "secretaire",
        "agenda-nouveau-rdv",
        "/apps/agenda?mode=week&doctor={doctor_id}",
        open_new_appointment,
    ),
    Screen("secretaire", "salle-attente", "/apps/waiting-room?doctor={doctor_id}"),
    Screen("secretaire", "cloture-journee", "/apps/waiting-room/cloture?doctor={doctor_id}"),
    Screen("secretaire", "factures", "/apps/billing"),
    Screen("secretaire", "facture", "/apps/billing/{invoice_id}"),
    Screen("secretaire", "cloture-caisse", "/apps/billing/cloture"),
    Screen("secretaire", "tableau-de-bord", "/apps/dashboards"),
    Screen("secretaire", "menu-utilisateur", "/", open_user_menu),
    Screen("secretaire", "recherche-globale", "/", open_palette),
    Screen("secretaire", "changer-mot-de-passe", "/changer-mot-de-passe"),
    Screen("secretaire", "page-403", "/apps/settings", lands="/403"),
    Screen("secretaire", "page-404", "/apps/inexistante", lands="/404"),
    # Médecin
    Screen("medecin", "lanceur", "/"),
    Screen("medecin", "dossier-patient", "/apps/patients/{patient_id}"),
    Screen("medecin", "consultation", "/apps/consultations/{consultation_id}"),
    Screen(
        "medecin",
        "consultation-finaliser",
        "/apps/consultations/{consultation_id}",
        open_finalize_dialog,
    ),
    Screen("medecin", "ordonnance", "/apps/prescriptions/{prescription_id}"),
    Screen("medecin", "salle-attente", "/apps/waiting-room"),
    Screen("medecin", "tableau-de-bord", "/apps/dashboards"),
    # Responsable
    Screen("responsable", "lanceur", "/"),
    Screen("responsable", "tableau-de-bord", "/apps/dashboards"),
    Screen("responsable", "journal-audit", "/apps/audit"),
    Screen("responsable", "parametres-cabinet", "/apps/settings"),
    Screen("responsable", "parametres-horaires", "/apps/settings/horaires"),
    Screen("responsable", "parametres-fermetures", "/apps/settings/fermetures"),
    Screen("responsable", "parametres-fermeture-nouvelle", "/apps/settings/fermetures/new"),
    Screen("responsable", "parametres-types", "/apps/settings/types-rendez-vous"),
    Screen("responsable", "parametres-type-nouveau", "/apps/settings/types-rendez-vous/new"),
    Screen("responsable", "parametres-actes", "/apps/settings/actes"),
    Screen("responsable", "parametres-acte-nouveau", "/apps/settings/actes/new"),
    Screen("responsable", "parametres-medecins", "/apps/settings/medecins"),
    Screen("responsable", "parametres-medecin", "/apps/settings/medecins", open_first_doctor),
    # Administrateur
    Screen("admin", "sante-systeme", "/apps/dashboards"),
    Screen("admin", "utilisateurs", "/apps/users"),
    Screen("admin", "utilisateur-nouveau", "/apps/users/new"),
    Screen("admin", "utilisateur-fiche", "/apps/users/{doctor_id}"),
]


@pytest.fixture(scope="module")
def data() -> Data:
    doctor = _staff_account("MEDECIN", "Imane", f"Acces{secrets.token_hex(2)}")
    ids = run_backend_script(
        _SETUP, {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    )
    return Data(doctor=doctor, ids=ids)


def axe_context(browser: Browser, account: Account | None) -> Iterator[BrowserContext]:
    """A context with axe installed, signed in once as `account` (anonymous if None)."""
    context = new_context(browser)
    install_axe(context)
    if account is not None:
        first = context.new_page()
        sign_in(first, account)
        expect(first.get_by_role("link", name="Tableaux de bord")).to_be_visible()
        first.close()
    yield context
    context.close()


@pytest.fixture(scope="module")
def contexts(
    browser: Browser,
    data: Data,
    secretary_account: Account,
    manager_account: Account,
    admin_account: Account,
) -> Iterator[dict[str, BrowserContext]]:
    """One signed-in context per role, opened on first use (the login is limited per IP)."""
    accounts = {
        "anonyme": None,
        "secretaire": secretary_account,
        "medecin": data.doctor,
        "responsable": manager_account,
        "admin": admin_account,
    }
    opened: dict[str, Iterator[BrowserContext]] = {}

    class Lazy(dict[str, BrowserContext]):
        def __missing__(self, role: str) -> BrowserContext:
            opened[role] = axe_context(browser, accounts[role])
            self[role] = next(opened[role])
            return self[role]

    yield Lazy()
    for generator in opened.values():
        next(generator, None)


def check_screen(
    screen: Screen,
    viewport: str,
    context: BrowserContext,
    data: Data,
    console_errors: list[str],
    dark: bool = False,
) -> None:
    page = context.new_page()
    try:
        record_console_errors(page, console_errors)
        page.set_viewport_size(VIEWPORTS[viewport])
        page.goto(data.url(screen.path))
        landing = screen.lands or data.url(screen.path).split("?")[0]
        expect(page).to_have_url(re.compile(rf"{re.escape(landing)}(\?.*)?$"))
        wait_until_settled(page)
        # The screen itself, not its load-error state.
        expect(page.get_by_role("button", name="Réessayer")).to_have_count(0)
        if dark:
            # The dark tokens, as the « Mode sombre » toggle applies them (ThemeService).
            page.evaluate("document.documentElement.setAttribute('data-theme', 'dark')")
            wait_until_settled(page)
        if screen.then is not None:
            screen.then(page)
            wait_until_settled(page)
        assert blocking_violations(page) == []
        assert_no_horizontal_overflow(page)
        assert console_errors == []
    finally:
        page.close()


@pytest.mark.parametrize("screen", SCREENS, ids=lambda s: f"{s.role}-{s.name}")
def test_ef72_ca12_screen_has_no_serious_axe_violation_in_dark_mode(
    screen: Screen,
    contexts: dict[str, BrowserContext],
    data: Data,
    console_errors: list[str],
):
    check_screen(screen, "1440", contexts[screen.role], data, console_errors, dark=True)


@pytest.mark.parametrize("viewport", list(VIEWPORTS))
@pytest.mark.parametrize("screen", SCREENS, ids=lambda s: f"{s.role}-{s.name}")
def test_ca12_enf18_enf20_screen_has_no_serious_axe_violation(
    screen: Screen,
    viewport: str,
    contexts: dict[str, BrowserContext],
    data: Data,
    console_errors: list[str],
):
    check_screen(screen, viewport, contexts[screen.role], data, console_errors)

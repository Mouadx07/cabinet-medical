"""Consultation workspace (T-32): the doctor starts a consultation from the record, types the
note, closes the tab and finds it again, finalizes it and adds an amendment.

EF-33 (start from the record), EF-35 (abnormal vitals highlighted), EF-36 (autosave, nothing
lost when the tab closes), EF-37 (confirmation, then locked: fields read-only), RG-16
(correction by amendment, below the untouched original). Fictitious data only: one new
doctor and one new patient per run.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import (
    COMPOSE,
    REPO_ROOT,
    Account,
    _staff_account,
    open_page,
    record_console_errors,
    signed_in_context,
)

#: Creates the run's patient with one severe allergy (values from the environment).
_SETUP = """
import json, os
from accounts.models import User
from patients.services import create_patient
from records.models import Allergy

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
patient = create_patient(doctor, last_name=f"Consult{os.environ['E2E_TAG']}", first_name='Test',
                         sex='M', birth_date='1984-03-14', phone='0661234567',
                         duplicate_justification='e2e')
Allergy.objects.create(patient=patient, substance='Pénicillines', dci_or_class='Bêta-lactamines',
                       type='drug', severity='severe', created_by=doctor)
name = f'{patient.first_name} {patient.last_name}'
print(json.dumps({'patient_id': str(patient.id), 'name': name}))
"""

WORKSPACE_URL = re.compile(r"/apps/consultations/[0-9a-f-]{36}$")


@dataclass(frozen=True)
class Case:
    doctor: Account
    patient_id: str
    name: str

    @property
    def start_url(self) -> str:
        return f"/apps/consultations/nouvelle?patient={self.patient_id}"


@pytest.fixture(scope="module")
def case() -> Case:
    doctor = _staff_account("MEDECIN", "Karim", f"Consult{secrets.token_hex(2)}")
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
    return Case(doctor=doctor, patient_id=data["patient_id"], name=data["name"])


@pytest.fixture(scope="module")
def doctor_context(browser: Browser, case: Case) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, case.doctor)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(doctor_context, console_errors)


def open_new_consultation(page: Page, case: Case) -> str:
    """Starts a consultation without appointment (EF-33) and returns its workspace URL."""
    page.goto(case.start_url)
    expect(page).to_have_url(WORKSPACE_URL)
    expect(page.get_by_test_id("patient-heading")).to_contain_text(case.name)
    expect(page.get_by_test_id("consultation-form")).to_be_visible()
    return page.url


def test_ef33_doctor_starts_a_consultation_from_the_record(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    page.goto(f"/apps/patients/{case.patient_id}")
    expect(page.get_by_test_id("patient-heading")).to_contain_text(case.name)
    page.get_by_role("link", name="Démarrer une consultation").click()

    expect(page).to_have_url(WORKSPACE_URL)
    expect(page.get_by_test_id("allergy-chip")).to_have_text(["Pénicillines · sévère"])
    expect(page.get_by_role("list", name="Statut de la consultation")).to_contain_text("Brouillon")
    expect(page.get_by_role("complementary", name="Assistant IA")).to_be_visible()
    assert console_errors == []


def test_ef36_close_tab_mid_edit_reopen_nothing_lost(
    doctor_context: BrowserContext, doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    url = open_new_consultation(page, case)
    page.get_by_label("Motif").fill("Suivi tension")
    page.get_by_label("Anamnèse").fill("Céphalées matinales depuis une semaine.")
    page.get_by_label("Systolique (mmHg)").fill("145")
    page.get_by_label("Diastolique (mmHg)").fill("92")
    # EF-35: the abnormal blood pressure is highlighted as typed.
    expect(page.get_by_test_id("vital-systolic")).to_have_attribute("data-abnormal", "true")
    expect(page.get_by_test_id("vitals-alert")).to_contain_text("Tension au-dessus de 140/90")

    # Closed mid-edit, before the 10 s autosave: the page saves as it goes away
    # (visibilitychange → hidden / pagehide, keepalive request). No beforeunload prompt is
    # run (Playwright's default), the same as a browser that closes the tab.
    page.close()

    reopened = doctor_context.new_page()
    record_console_errors(reopened, console_errors)
    try:
        reopened.goto(url)
        expect(reopened.get_by_label("Motif")).to_have_value("Suivi tension")
        expect(reopened.get_by_label("Anamnèse")).to_have_value(
            "Céphalées matinales depuis une semaine."
        )
        expect(reopened.get_by_label("Systolique (mmHg)")).to_have_value("145")
        expect(reopened.get_by_label("Diastolique (mmHg)")).to_have_value("92")

        # Then the 10 s autosave and its indicator, kept after a reload.
        reopened.get_by_label("Diagnostic", exact=True).fill("HTA insuffisamment contrôlée")
        expect(reopened.get_by_test_id("save-indicator")).to_contain_text(
            re.compile(r"Enregistré à \d{2}:\d{2}"), timeout=15_000
        )
        reopened.reload()
        expect(reopened.get_by_label("Diagnostic", exact=True)).to_have_value(
            "HTA insuffisamment contrôlée"
        )
    finally:
        reopened.close()
    assert console_errors == []


def test_ef37_finalize_makes_fields_read_only(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    open_new_consultation(page, case)
    page.get_by_label("Motif").fill("Certificat de sport")
    page.get_by_label("Conduite à tenir").fill("Apte au sport.")

    page.get_by_role("button", name="Finaliser", exact=True).click()
    dialog = page.get_by_role("alertdialog", name="Finaliser la consultation ?")
    expect(dialog).to_contain_text(f"La consultation de {case.name} du")
    dialog.get_by_role("button", name="Finaliser la consultation").click()

    expect(
        page.get_by_role("alert").get_by_text(f"Consultation de {case.name} finalisée.")
    ).to_be_visible()
    expect(page.get_by_test_id("finalized-banner")).to_contain_text("Consultation finalisée le")
    for label in ("Motif", "Conduite à tenir", "Systolique (mmHg)", "Poids (kg)"):
        expect(page.get_by_label(label)).not_to_be_editable()
    expect(page.get_by_label("Conduite à tenir")).to_have_value("Apte au sport.")
    expect(page.get_by_role("button", name="Finaliser", exact=True)).to_have_count(0)

    # Still locked after a reload (the server holds it).
    page.reload()
    expect(page.get_by_label("Motif")).not_to_be_editable()
    expect(page.get_by_label("Motif")).to_have_value("Certificat de sport")
    assert console_errors == []


def test_rg16_amendment_shown_below_the_untouched_original(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    open_new_consultation(page, case)
    page.get_by_label("Diagnostic", exact=True).fill("Rhinopharyngite")
    page.get_by_role("button", name="Finaliser", exact=True).click()
    page.get_by_role("alertdialog").get_by_role("button", name="Finaliser la consultation").click()
    expect(page.get_by_test_id("finalized-banner")).to_be_visible()

    amendments = page.get_by_test_id("amendments")
    expect(amendments).to_contain_text("Aucun avenant.")
    amendments.get_by_role("button", name="Ajouter un avenant").click()
    amendments.get_by_label("Motif de l’avenant").fill("Précision du diagnostic")
    amendments.get_by_label("Texte de l’avenant").fill("Rhinopharyngite virale, sans surinfection.")
    amendments.get_by_role("button", name="Ajouter l’avenant").click()

    expect(
        page.get_by_role("alert").get_by_text("Avenant ajouté à la consultation.")
    ).to_be_visible()
    expect(page.get_by_test_id("amendment")).to_contain_text("Précision du diagnostic")
    expect(page.get_by_label("Diagnostic", exact=True)).to_have_value("Rhinopharyngite")
    page.reload()
    expect(page.get_by_test_id("amendment")).to_contain_text("Rhinopharyngite virale")
    assert console_errors == []

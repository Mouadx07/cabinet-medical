"""Prescriptions UI (T-39): the doctor prescribes from the consultation, is blocked by the
patient's allergy, justifies the override, validates and gets the PDF; then issues a sick-leave
certificate from its template.

EF-39 (catalog line), EF-40 / RG-18 (blocking allergy alert, justification of 10 characters at
least), RG-17 (validation numbers ORD-AAAA-NNNNN and locks), EF-41 (PDF preview and
download), EF-42 (certificate from a template, CRT-AAAA-NNNNN, D-53). Fictitious data only: one
new doctor and one new patient with a penicillin allergy per run.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import COMPOSE, REPO_ROOT, Account, _staff_account, open_page, signed_in_context

#: Creates the run's patient with a penicillin allergy (values from the environment).
_SETUP = """
import json, os
from accounts.models import User
from patients.services import create_patient
from records.models import Allergy

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
patient = create_patient(doctor, last_name=f"Presc{os.environ['E2E_TAG']}", first_name='Test',
                         sex='F', birth_date='1979-05-02', phone='0661234568',
                         duplicate_justification='e2e')
Allergy.objects.create(patient=patient, substance='Pénicillines', dci_or_class='Bêta-lactamines',
                       type='drug', severity='severe', created_by=doctor)
name = f'{patient.first_name} {patient.last_name}'
print(json.dumps({'patient_id': str(patient.id), 'name': name}))
"""

WORKSPACE_URL = re.compile(r"/apps/consultations/[0-9a-f-]{36}$")
PRESCRIPTION_URL = re.compile(r"/apps/prescriptions/[0-9a-f-]{36}$")


@dataclass(frozen=True)
class Case:
    doctor: Account
    patient_id: str
    name: str


@pytest.fixture(scope="module")
def case() -> Case:
    doctor = _staff_account("MEDECIN", "Nadia", f"Presc{secrets.token_hex(2)}")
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


def open_new_consultation(page: Page, case: Case) -> None:
    page.goto(f"/apps/consultations/nouvelle?patient={case.patient_id}")
    expect(page).to_have_url(WORKSPACE_URL)
    expect(page.get_by_test_id("patient-heading")).to_contain_text(case.name)


def test_ef40_rg18_allergy_block_justify_validate_pdf(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    open_new_consultation(page, case)
    page.get_by_role("button", name="Prescrire").click()
    expect(page).to_have_url(PRESCRIPTION_URL)
    expect(page.get_by_test_id("prescription-title")).to_have_text("Ordonnance brouillon")
    expect(page.get_by_test_id("lines-empty")).to_be_visible()

    # EF-39: a catalog medication chosen from the suggestions.
    page.get_by_role("button", name="Ajouter une ligne").click()
    medication = page.get_by_role("combobox", name="Médicament")
    medication.press_sequentially("amoxi")
    page.get_by_role("option", name=re.compile(r"^Amoxicilline 500 mg gélule")).click()
    expect(medication).to_have_value("Amoxicilline 500 mg")
    expect(page.get_by_test_id("line-dosage")).to_have_value("500 mg")
    page.get_by_test_id("line-posology").fill("1 gélule 3 fois par jour")
    page.get_by_test_id("line-duration").fill("7")

    # EF-40 / RG-18: the save is blocked by the penicillin allergy.
    page.get_by_role("button", name="Enregistrer le brouillon").click()
    dialog = page.get_by_role("alertdialog", name="Alerte allergie")
    expect(dialog).to_be_visible()
    expect(dialog.get_by_test_id("allergy-item")).to_contain_text("Pénicillines")
    justification = dialog.get_by_role("textbox")
    justification.fill("  trop co  ")
    dialog.get_by_role("button", name="Passer outre et enregistrer").click()
    expect(dialog).to_contain_text("La justification doit compter au moins 10 caractères.")
    expect(dialog).to_be_visible()

    justification.fill("Tolérance documentée lors d'un traitement en 2024")
    dialog.get_by_role("button", name="Passer outre et enregistrer").click()
    expect(dialog).to_be_hidden()
    expect(page.get_by_test_id("line-alert")).to_contain_text("Passé outre")

    # RG-17: validation numbers and locks the prescription.
    page.get_by_role("button", name="Valider l’ordonnance").first.click()
    confirm = page.get_by_role("alertdialog", name="Valider l’ordonnance ?")
    expect(confirm).to_contain_text(case.name)
    confirm.get_by_test_id("validate-confirm").click()
    expect(page.get_by_test_id("prescription-title")).to_have_text(
        re.compile(r"^Ordonnance ORD-\d{4}-\d{5}$")
    )
    expect(page.get_by_test_id("validated-banner")).to_be_visible()
    expect(page.get_by_test_id("lines-list")).to_contain_text("Amoxicilline 500 mg")
    number = page.get_by_test_id("prescription-title").inner_text().removeprefix("Ordonnance ")

    # EF-41: preview, then download from the preview.
    page.get_by_role("button", name="Aperçu PDF").click()
    preview = page.get_by_test_id("pdf-preview")
    expect(preview.get_by_test_id("pdf-frame")).to_be_visible()
    with page.expect_download() as download_info:
        preview.get_by_test_id("pdf-download").click()
    assert download_info.value.suggested_filename == f"{number}.pdf"
    preview.get_by_role("button", name="Fermer l’aperçu").click()
    expect(preview).to_be_hidden()
    # The blocked save is the 409 `allergy_alert` by design (RG-18): Chromium logs it once.
    expected = [error for error in console_errors if "status of 409" in error]
    assert len(expected) == 1
    assert [error for error in console_errors if "status of 409" not in error] == []


def test_ef42_sick_leave_certificate_pdf(doctor_page: Page, case: Case, console_errors: list[str]):
    page = doctor_page
    open_new_consultation(page, case)
    page.get_by_role("button", name="Rédiger un document").click()
    form = page.get_by_test_id("document-form")
    form.get_by_label("Modèle").select_option("certificate_sick_leave")
    form.get_by_role("button", name="Émettre le document").click()
    expect(form.get_by_label("Premier jour de l’arrêt")).to_have_attribute("aria-invalid", "true")

    form.get_by_label("Premier jour de l’arrêt").fill("2026-12-07")
    form.get_by_label("Nombre de jours").fill("3")
    form.get_by_role("button", name="Émettre le document").click()

    preview = page.get_by_test_id("pdf-preview")
    expect(preview.get_by_test_id("pdf-frame")).to_be_visible()
    with page.expect_download() as download_info:
        preview.get_by_test_id("pdf-download").click()
    assert re.fullmatch(r"CRT-\d{4}-\d{5}\.pdf", download_info.value.suggested_filename)
    preview.get_by_role("button", name="Fermer l’aperçu").click()
    expect(page.get_by_test_id("consultation-generated-documents")).to_contain_text("CRT-")
    assert console_errors == []

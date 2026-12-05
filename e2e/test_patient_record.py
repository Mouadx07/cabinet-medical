"""Patient medical tabs (T-31): what the secretary and the doctor see on the same file.

D-11 / RG-30 / EF-18 / EF-20: the red allergy chips and the clinical tabs (Dossier médical,
Consultations, Documents) are the doctor's; the secretary sees the file's identity and the
« Rendez-vous » tab only (moved from T-23, D-46). EF-24: an attachment over 10 Mo is refused
before anything is sent. Fictitious data only: one new doctor and one new patient per run.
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

#: Creates the run's patient with one severe allergy (values from the environment).
_SETUP = """
import json, os
from accounts.models import User
from patients.services import create_patient
from records.models import Allergy

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
patient = create_patient(doctor, last_name=f"Dossier{os.environ['E2E_TAG']}", first_name='Test',
                         sex='F', birth_date='1984-03-14', phone='0661234567',
                         duplicate_justification='e2e')
Allergy.objects.create(patient=patient, substance='Pénicillines', dci_or_class='Bêta-lactamines',
                       type='drug', severity='severe', created_by=doctor)
print(json.dumps({'patient_id': str(patient.id)}))
"""

ELEVEN_MB = 11 * 1024 * 1024


@dataclass(frozen=True)
class RecordFile:
    doctor: Account
    patient_id: str

    @property
    def url(self) -> str:
        return f"/apps/patients/{self.patient_id}"


@pytest.fixture(scope="module")
def record_file() -> RecordFile:
    doctor = _staff_account("MEDECIN", "Karim", f"Dossier{secrets.token_hex(2)}")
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
    return RecordFile(doctor=doctor, patient_id=data["patient_id"])


@pytest.fixture(scope="module")
def doctor_context(browser: Browser, record_file: RecordFile) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, record_file.doctor)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(doctor_context, console_errors)


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


def open_file(page: Page, record_file: RecordFile) -> None:
    page.goto(record_file.url)
    expect(page.get_by_test_id("patient-heading")).to_contain_text("Test Dossier")
    expect(page.get_by_role("tablist", name="Dossier du patient")).to_be_visible()


def test_d11_secretary_does_not_see_the_allergy_chips(
    secretary_page: Page, record_file: RecordFile, console_errors: list[str]
):
    page = secretary_page
    open_file(page, record_file)

    expect(page.get_by_test_id("patient-header")).to_be_visible()
    expect(page.get_by_test_id("allergy-chips")).to_have_count(0)
    expect(page.get_by_text("Pénicillines")).to_have_count(0)
    # T-41 (D-54): the secretary bills, so she also has the « Factures » tab.
    expect(page.get_by_role("tab")).to_have_text(["Rendez-vous", "Factures"])
    expect(page.get_by_role("button", name="Exporter le dossier")).to_have_count(0)
    assert console_errors == []


def test_d11_doctor_sees_the_allergy_chips_and_the_record_tabs(
    doctor_page: Page, record_file: RecordFile, console_errors: list[str]
):
    page = doctor_page
    open_file(page, record_file)

    expect(page.get_by_test_id("allergy-chip")).to_have_text(["Pénicillines · sévère"])
    expect(page.get_by_role("tab")).to_have_text(
        ["Dossier médical", "Consultations", "Documents", "Rendez-vous", "Factures"]
    )
    expect(page.get_by_test_id("allergy")).to_contain_text("Bêta-lactamines")
    assert console_errors == []


def test_ef24_upload_rejects_11_mb_file(
    doctor_page: Page, record_file: RecordFile, console_errors: list[str]
):
    page = doctor_page
    open_file(page, record_file)
    page.get_by_role("tab", name="Documents").click()
    expect(page.get_by_text("Aucune pièce jointe.")).to_be_visible()

    sent: list[str] = []
    page.on(
        "request",
        lambda request: (
            sent.append(request.url)
            if request.method == "POST" and re.search(r"/attachments$", request.url)
            else None
        ),
    )
    page.get_by_label("Fichier").set_input_files(
        {
            "name": "scanner.pdf",
            "mimeType": "application/pdf",
            "buffer": b"%PDF-1.7\n" + b"0" * ELEVEN_MB,
        }
    )
    page.get_by_role("button", name="Ajouter la pièce jointe").click()

    expect(
        page.get_by_text("Le fichier dépasse 10 Mo. Choisissez un fichier plus léger.")
    ).to_be_visible()
    expect(page.get_by_text("Aucune pièce jointe.")).to_be_visible()
    assert sent == []
    assert console_errors == []

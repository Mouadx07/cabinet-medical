"""An AI outage alters no data (T-47): Ollama really unreachable, no mock in the browser.

CA-06 (« Test avec Ollama arrêté »), IA-04 (Ollama down → controlled error, never a 500; the
notes are kept). Ollama runs natively on the host (D-29), so the test cuts it off instead of
stopping it: the ai-service container leaves its egress network, the only way it reaches the
host. Django and the ai-service stay up, exactly as when Ollama is stopped; the network is given
back in the teardown, whatever happens. Fictitious data only: one new doctor and one new
patient per run.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from pages import WORKSPACE, ConsultationPage
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import (
    COMPOSE,
    REPO_ROOT,
    Account,
    _staff_account,
    open_page,
    run_backend_script,
    signed_in_context,
)

_SETUP = """
import json, os
from accounts.models import User
from patients.services import create_patient

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
patient = create_patient(doctor, last_name=f"Panne{os.environ['E2E_TAG']}", first_name='Test',
                         sex='M', birth_date='1975-11-30', phone='0661234567',
                         duplicate_justification='e2e')
name = f'{patient.first_name} {patient.last_name}'
print(json.dumps({'patient_id': str(patient.id), 'name': name}))
"""

#: The stored consultation, every field the doctor or the AI could change (CA-06).
_SNAPSHOT = """
import json, os
from django.forms.models import model_to_dict
from consultations.models import Consultation

consultation = Consultation.objects.get(pk=os.environ['E2E_CONSULTATION'])
data = model_to_dict(consultation)
data.update(version=consultation.version, updated_at=consultation.updated_at.isoformat())
print(json.dumps(data, default=str))
"""

#: What the ai-service reports about Ollama (its /health never fails, D-29).
_OLLAMA_STATUS = (
    "import json, urllib.request; "
    "print(json.load(urllib.request.urlopen('http://localhost:8001/health', timeout=10))['ollama'])"
)


@dataclass(frozen=True)
class Case:
    doctor: Account
    patient_id: str
    name: str


def _docker(*args: str) -> str:
    result = subprocess.run(  # noqa: S603 - fixed argv, no shell
        list(args), cwd=REPO_ROOT, check=True, capture_output=True, text=True
    )
    return result.stdout.strip()


def ollama_status() -> str:
    return _docker(*COMPOSE, "exec", "-T", "ai-service", "python", "-c", _OLLAMA_STATUS)


@pytest.fixture
def ollama_unreachable() -> Iterator[None]:
    """Cuts the ai-service off from the host's Ollama for one test, then reconnects it."""
    container = _docker(*COMPOSE, "ps", "-q", "ai-service")
    networks = json.loads(
        _docker("docker", "inspect", "-f", "{{json .NetworkSettings.Networks}}", container)
    )
    egress = next(name for name in networks if name.endswith("_ai-egress"))
    _docker("docker", "network", "disconnect", egress, container)
    try:
        assert ollama_status() == "down"
        yield
    finally:
        _docker("docker", "network", "connect", egress, container)


@pytest.fixture(scope="module")
def case() -> Case:
    doctor = _staff_account("MEDECIN", "Driss", f"Panne{secrets.token_hex(2)}")
    data = run_backend_script(
        _SETUP, {"E2E_DOCTOR": doctor.email, "E2E_TAG": secrets.token_hex(3).upper()}
    )
    return Case(doctor=doctor, **data)


@pytest.fixture(scope="module")
def doctor_context(browser: Browser, case: Case) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, case.doctor)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(doctor_context, console_errors)


def snapshot(consultation_id: str) -> dict[str, object]:
    return run_backend_script(_SNAPSHOT, {"E2E_CONSULTATION": consultation_id})


def test_ca06_ia04_ollama_unreachable_alters_no_data(
    doctor_page: Page, case: Case, ollama_unreachable: None, console_errors: list[str]
):
    page = doctor_page
    page.goto(f"/apps/consultations/nouvelle?patient={case.patient_id}")
    expect(page).to_have_url(WORKSPACE)
    consultation_id = page.url.rsplit("/", 1)[-1]
    workspace = ConsultationPage(page)
    page.get_by_label("Motif", exact=True).fill("Douleur abdominale")
    page.get_by_label("Anamnèse", exact=True).fill(
        "Douleur epigastrique depuis 2 jours, sans vomissement."
    )
    workspace.wait_for_autosave()
    before = snapshot(consultation_id)

    # The real chain browser → Django → ai-service → (no Ollama): a controlled 503, no 500.
    with page.expect_response(re.compile(r"/api/consultations/.+/ai/soap-draft$")) as answer:
        workspace.generate_draft()
    assert answer.value.status == 503
    assert answer.value.json()["code"] == "ai_unavailable"
    expect(workspace.assistant.get_by_role("alert")).to_contain_text(
        "Assistant indisponible, vos notes sont conservées."
    )
    expect(workspace.assistant.get_by_role("button", name="Réessayer")).to_be_visible()
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(
        "Douleur epigastrique depuis 2 jours, sans vomissement."
    )

    # Nothing changed in the database, and the reloaded workspace shows the same draft.
    assert snapshot(consultation_id) == before
    page.reload()
    expect(page.get_by_label("Motif", exact=True)).to_have_value("Douleur abdominale")
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(
        "Douleur epigastrique depuis 2 jours, sans vomissement."
    )
    workspace.expect_draft()
    expect(page.get_by_text("Issu d’un brouillon IA")).to_have_count(0)
    # Chromium logs the 503 itself; nothing else may fail.
    assert [e for e in console_errors if "status of 503" not in e] == []

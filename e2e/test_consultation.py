"""Consultation workspace (T-32): the doctor starts a consultation from the record, types the
note, closes the tab and finds it again, finalizes it and adds an amendment.

EF-33 (start from the record), EF-35 (abnormal vitals highlighted), EF-36 (autosave, nothing
lost when the tab closes), EF-37 (confirmation, then locked: fields read-only), RG-16
(correction by amendment, below the untouched original). AI panel (T-35), the AI answer
mocked in the browser: RG-19 (only accepted sections enter the consultation, tagged « Issu
d'un brouillon IA »), IA-03 (still a draft until finalized), IA-04 (failure keeps the
notes). Fictitious data only: one new doctor and one new patient per run.
"""

import json
import re
import secrets
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, Route, expect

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
    page.get_by_label("Motif", exact=True).fill("Suivi tension")
    page.get_by_label("Anamnèse", exact=True).fill("Céphalées matinales depuis une semaine.")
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
        expect(reopened.get_by_label("Motif", exact=True)).to_have_value("Suivi tension")
        expect(reopened.get_by_label("Anamnèse", exact=True)).to_have_value(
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
    page.get_by_label("Motif", exact=True).fill("Certificat de sport")
    page.get_by_label("Conduite à tenir", exact=True).fill("Apte au sport.")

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
    expect(page.get_by_label("Conduite à tenir", exact=True)).to_have_value("Apte au sport.")
    expect(page.get_by_role("button", name="Finaliser", exact=True)).to_have_count(0)

    # Still locked after a reload (the server holds it).
    page.reload()
    expect(page.get_by_label("Motif", exact=True)).not_to_be_editable()
    expect(page.get_by_label("Motif", exact=True)).to_have_value("Certificat de sport")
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


# --- AI panel (T-35) -----------------------------------------------------------------------

AI_ROUTE = "**/api/consultations/*/ai/soap-draft"

#: The mocked IA-F1 answer (cahier §7.3), what Django returns after the ai-service.
SOAP_DRAFT = {
    "draft": {
        "subjectif": "Céphalées matinales depuis une semaine, sans douleur thoracique.",
        "objectif": {
            "constantes": {
                "ta_systolique": 145,
                "ta_diastolique": 92,
                "temperature": None,
                "fc": 78,
                "poids": None,
                "spo2": None,
            },
            "examen": "Examen cardio-pulmonaire sans particularité.",
        },
        "analyse": "HTA insuffisamment contrôlée.",
        "plan": "Bilan rénal et ionogramme. Contrôle dans 4 semaines.",
        "informations_manquantes": ["Température"],
        "avertissements": ["« MAPA ? » est une question dans vos notes : reprise telle quelle."],
    },
    "model": "qwen2.5:7b",
    "prompt_version": "soap_v1",
}


def test_rg19_accept_two_sections_reject_one_consultation_stays_draft(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    sent: list[dict[str, str]] = []

    def answer(route: Route) -> None:
        sent.append(route.request.post_data_json)
        route.fulfill(status=200, content_type="application/json", body=json.dumps(SOAP_DRAFT))

    page.route(AI_ROUTE, answer)
    url = open_new_consultation(page, case)
    page.get_by_label("Motif", exact=True).fill("Suivi HTA")
    page.get_by_label("Anamnèse", exact=True).fill("cephalees matinales 1 sem")
    page.get_by_label("Conduite à tenir", exact=True).fill("bilan renal")
    page.get_by_label("Diagnostic", exact=True).fill("HTA mal controlee")

    panel = page.get_by_role("complementary", name="Assistant IA")
    panel.get_by_role("button", name="Générer le brouillon").click()
    expect(panel.get_by_test_id("ai-draft-badge")).to_have_text("Brouillon IA")
    # D-51: the sections as displayed; IA-05: nothing that names the patient.
    assert sent[0]["notes"].startswith("Motif : Suivi HTA\nAnamnèse : cephalees matinales 1 sem")
    assert case.name.split()[-1] not in sent[0]["notes"]

    panel.get_by_test_id("ai-accept-subjectif").click()
    panel.get_by_test_id("ai-accept-plan").click()
    panel.get_by_test_id("ai-reject-analyse").click()

    expect(panel.get_by_test_id("ai-progress")).to_have_text("2 / 4 acceptées")
    expect(panel.get_by_test_id("ai-section-subjectif")).to_have_attribute("data-state", "accepted")
    expect(panel.get_by_test_id("ai-section-analyse")).to_have_attribute("data-state", "rejected")
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(
        SOAP_DRAFT["draft"]["subjectif"]
    )
    expect(page.get_by_label("Conduite à tenir", exact=True)).to_have_value(
        SOAP_DRAFT["draft"]["plan"]
    )
    # The rejected section left the doctor's own diagnosis as typed.
    expect(page.get_by_label("Diagnostic", exact=True)).to_have_value("HTA mal controlee")
    expect(page.locator("#note-anamnesis-tag")).to_have_text("Issu d’un brouillon IA")
    expect(page.locator("#note-plan-tag")).to_have_text("Issu d’un brouillon IA")
    expect(page.locator("#note-diagnosis-tag")).to_have_count(0)
    # No model name in the footer (D-61).
    expect(panel).to_contain_text("Généré localement sur le serveur du cabinet · ")
    expect(panel).not_to_contain_text("qwen2.5:7b")

    # Saved by the autosave, still a draft (IA-03): kept and tagged after a reload.
    expect(page.get_by_test_id("save-indicator")).to_contain_text(
        re.compile(r"Enregistré à \d{2}:\d{2}"), timeout=15_000
    )
    page.goto(url)
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value(
        SOAP_DRAFT["draft"]["subjectif"]
    )
    expect(page.locator("#note-anamnesis-tag")).to_have_text("Issu d’un brouillon IA")
    expect(page.locator("#note-plan-tag")).to_have_text("Issu d’un brouillon IA")
    expect(page.get_by_role("button", name="Finaliser", exact=True)).to_be_enabled()
    expect(page.get_by_test_id("finalized-banner")).to_have_count(0)
    assert console_errors == []


def test_ia04_unavailable_assistant_keeps_the_notes(
    doctor_page: Page, case: Case, console_errors: list[str]
):
    page = doctor_page
    page.route(
        AI_ROUTE,
        lambda route: route.fulfill(
            status=503,
            content_type="application/json",
            body=json.dumps(
                {
                    "code": "ai_unavailable",
                    "message": "Assistant indisponible, vos notes sont conservées.",
                }
            ),
        ),
    )
    open_new_consultation(page, case)
    page.get_by_label("Anamnèse", exact=True).fill("Toux sèche depuis 3 jours.")
    panel = page.get_by_role("complementary", name="Assistant IA")
    panel.get_by_role("button", name="Générer le brouillon").click()

    expect(panel.get_by_role("alert")).to_contain_text(
        "Assistant indisponible, vos notes sont conservées."
    )
    expect(page.get_by_label("Anamnèse", exact=True)).to_have_value("Toux sèche depuis 3 jours.")
    expect(panel.get_by_role("button", name="Réessayer")).to_be_visible()
    # Chromium logs the mocked 503 itself; nothing else may fail.
    assert [e for e in console_errors if "status of 503" not in e] == []

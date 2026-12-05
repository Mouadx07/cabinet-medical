"""Billing UI (T-41): the doctor finishes a consultation with « Terminer et facturer », completes
and issues the draft invoice; the secretary records two partial payments and the invoice is
« Payée ».

EF-38 (finalize + draft invoice in one step, no appointment → draft without lines, D-54),
EF-46 (lines act x quantity, server totals), RG-21/RG-22 (issue → FAC-AAAA-NNNNN, read only),
EF-48 / RG-23 / RG-24 (partial payments, computed status). Fictitious data only: one new doctor,
one new patient and one new act per run.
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

#: Creates the run's patient and a billable act (values from the environment).
_SETUP = """
import json, os
from decimal import Decimal
from accounts.models import User
from patients.services import create_patient
from settings_app.models import Act

doctor = User.objects.get(email=os.environ['E2E_DOCTOR'])
tag = os.environ['E2E_TAG']
patient = create_patient(doctor, last_name=f"Fact{tag}", first_name='Test', sex='M',
                         birth_date='1980-01-15', phone='0661234569',
                         duplicate_justification='e2e')
act = Act.objects.create(code=f"E2E{tag}", label=f"Consultation e2e {tag}",
                         price=Decimal('300.00'), created_by=doctor)
name = f'{patient.first_name} {patient.last_name}'
print(json.dumps({'patient_id': str(patient.id), 'name': name, 'act_id': str(act.id)}))
"""

WORKSPACE_URL = re.compile(r"/apps/consultations/[0-9a-f-]{36}$")
INVOICE_URL = re.compile(r"/apps/billing/[0-9a-f-]{36}$")


@dataclass(frozen=True)
class Case:
    doctor: Account
    patient_id: str
    name: str
    act_id: str


@pytest.fixture(scope="module")
def case() -> Case:
    doctor = _staff_account("MEDECIN", "Samir", f"Fact{secrets.token_hex(2)}")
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
    return Case(
        doctor=doctor, patient_id=data["patient_id"], name=data["name"], act_id=data["act_id"]
    )


@pytest.fixture(scope="module")
def doctor_context(browser: Browser, case: Case) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, case.doctor)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(doctor_context, console_errors)


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


def pay(page: Page, amount: str, mode: str) -> None:
    page.get_by_test_id("invoice-pay").click()
    form = page.get_by_test_id("payment-form")
    form.get_by_label("Montant (MAD)").fill(amount)
    form.get_by_label("Mode de paiement").select_option(mode)
    form.get_by_test_id("payment-submit").click()
    expect(form).to_be_hidden()


def test_ef38_ef48_consultation_invoice_two_partial_payments_paid(
    doctor_page: Page, secretary_page: Page, case: Case, console_errors: list[str]
):
    # EF-38: « Terminer et facturer » finalizes the consultation and opens its draft invoice.
    page = doctor_page
    page.goto(f"/apps/consultations/nouvelle?patient={case.patient_id}")
    expect(page).to_have_url(WORKSPACE_URL)
    page.get_by_role("button", name="Terminer et facturer").click()
    confirm = page.get_by_role("alertdialog", name="Terminer et facturer la consultation ?")
    expect(confirm).to_contain_text(case.name)
    confirm.get_by_test_id("finalize-confirm").click()
    expect(page).to_have_url(INVOICE_URL)
    invoice_url = page.url
    expect(page.get_by_test_id("invoice-heading")).to_have_text(f"Facture brouillon de {case.name}")
    # No appointment, so no default act: the draft has no line yet (D-54).
    expect(page.get_by_test_id("no-lines")).to_be_visible()

    # EF-46: the act is added, saved, then the invoice is issued (RG-21, RG-22).
    page.get_by_role("button", name="Ajouter un acte").click()
    page.get_by_test_id("line-act").select_option(case.act_id)
    expect(page.get_by_test_id("total-total")).to_contain_text("300,00")
    page.get_by_role("button", name="Enregistrer le brouillon").click()
    expect(page.get_by_test_id("form-save-state")).to_contain_text("Enregistré")
    page.get_by_role("button", name="Émettre la facture").click()
    issue = page.get_by_role("alertdialog", name=f"Émettre la facture de {case.name} ?")
    issue.get_by_test_id("action-confirm").click()
    expect(page.get_by_test_id("invoice-heading")).to_have_text(
        re.compile(r"^\s*Facture FAC-\d{4}-\d{5}\s*$")
    )
    expect(page.get_by_test_id("invoice-banner")).to_be_visible()
    expect(page.get_by_role("button", name="Enregistrer le brouillon")).to_have_count(0)

    # EF-48 / RG-24: two partial payments by the secretary, then « Payée ».
    page = secretary_page
    page.goto(invoice_url)
    stepper = page.get_by_role("list", name="Statut de la facture")
    expect(stepper.locator('[aria-current="step"]')).to_contain_text("Émise")
    pay(page, "100", "cash")
    expect(stepper.locator('[aria-current="step"]')).to_contain_text("Partiellement payée")
    expect(page.get_by_test_id("total-remaining")).to_contain_text("200,00")
    pay(page, "200", "card")
    expect(stepper.locator('[aria-current="step"]')).to_contain_text("Payée")
    expect(page.get_by_test_id("total-remaining")).to_contain_text("0,00")
    expect(page.get_by_test_id("invoice-pay")).to_have_count(0)
    expect(page.get_by_test_id("payments").locator("tbody tr")).to_have_count(2)
    # The secretary issues no credit note (§3.2).
    expect(page.get_by_test_id("invoice-credit")).to_have_count(0)
    assert console_errors == []

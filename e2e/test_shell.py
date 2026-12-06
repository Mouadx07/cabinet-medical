"""Shell: Ctrl+K command palette (EF-69, T-54) and dark mode remembered per user (EF-72, T-55).

Fictitious data only: one patient with a draft invoice per run, one new doctor.
"""

import re
import secrets
from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import (
    Account,
    _staff_account,
    new_context,
    open_page,
    record_console_errors,
    run_backend_script,
    sign_in,
    signed_in_context,
)

_SETUP = """
import json, os
from decimal import Decimal
from accounts.models import User
from billing.services import create_draft
from patients.services import create_patient
from settings_app.models import Act

actor = User.objects.get(email=os.environ['E2E_ACTOR'])
tag = os.environ['E2E_TAG']
patient = create_patient(actor, last_name=os.environ['E2E_LAST_NAME'], first_name='Kenza',
                         sex='F', birth_date='1987-03-09', phone='0662345678',
                         duplicate_justification='e2e')
act = Act.objects.create(code=f'PL{tag}', label=f'Consultation palette {tag}',
                         price=Decimal('200.00'), created_by=actor)
create_draft(actor, patient, lines=[{'act': act}])
print(json.dumps({'patient_id': str(patient.id), 'file_number': patient.file_number}))
"""


def _letters(size: int = 8) -> str:
    return "".join(secrets.choice("bcdfghjklmnpqrstvwxz") for _ in range(size))


@pytest.fixture(scope="module")
def patient(secretary_account: Account) -> dict[str, str]:
    last_name = f"Palette{_letters()}".capitalize()
    data = run_backend_script(
        _SETUP,
        {
            "E2E_ACTOR": secretary_account.email,
            "E2E_TAG": secrets.token_hex(3).upper(),
            "E2E_LAST_NAME": last_name,
        },
    )
    return {**data, "last_name": last_name}


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


@pytest.fixture(scope="module")
def manager_context(browser: Browser, manager_account: Account) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, manager_account)


def open_palette(page: Page) -> None:
    # The shortcut works once the session is restored (the systray is drawn).
    expect(page.get_by_test_id("avatar")).to_be_visible()
    page.keyboard.press("Control+k")
    expect(page.get_by_role("dialog", name="Recherche globale")).to_be_visible()
    expect(page.get_by_test_id("palette-input")).to_be_focused()


# --- EF-69: Ctrl+K command palette -------------------------------------------------------------


def test_ef69_ctrl_k_finds_a_patient_and_opens_the_record(
    secretary_page: Page, patient: dict[str, str], console_errors: list[str]
):
    page = secretary_page
    page.goto("/apps/agenda")
    open_palette(page)

    page.get_by_test_id("palette-input").fill(patient["last_name"].lower())

    listbox = page.get_by_role("listbox")
    expect(listbox.get_by_role("group", name="Patients")).to_be_visible()
    expect(listbox.get_by_role("group", name="Factures")).to_be_visible()
    option = listbox.get_by_role("option", name=re.compile(patient["file_number"]))
    expect(option).to_have_attribute("aria-selected", "true")
    page.keyboard.press("Enter")

    expect(page).to_have_url(re.compile(rf"/apps/patients/{patient['patient_id']}$"))
    expect(page.get_by_role("dialog", name="Recherche globale")).to_have_count(0)
    assert console_errors == []


def test_ef69_screens_open_from_the_palette_and_escape_gives_focus_back(
    secretary_page: Page, console_errors: list[str]
):
    page = secretary_page
    page.goto("/apps/patients")
    search = page.get_by_test_id("search-button")
    search.click()
    expect(page.get_by_test_id("palette-input")).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog", name="Recherche globale")).to_have_count(0)
    expect(search).to_be_focused()

    open_palette(page)
    page.get_by_test_id("palette-input").fill("cloture de caisse")
    page.keyboard.press("Enter")

    expect(page).to_have_url(re.compile(r"/apps/billing/cloture$"))
    assert console_errors == []


def test_ef69_secretary_never_gets_clinical_screens(secretary_page: Page):
    page = secretary_page
    page.goto("/")
    open_palette(page)

    page.get_by_test_id("palette-input").fill("consultation")

    expect(page.get_by_role("option")).to_have_count(0)
    expect(page.get_by_test_id("palette-empty")).to_be_visible()


def test_ef69_responsable_finds_invoices_but_no_patient(
    manager_context: BrowserContext, patient: dict[str, str], console_errors: list[str]
):
    page = manager_context.new_page()
    record_console_errors(page, console_errors)
    try:
        page.goto("/")
        open_palette(page)
        page.get_by_test_id("palette-input").fill(patient["last_name"])

        listbox = page.get_by_role("listbox")
        expect(listbox.get_by_role("group", name="Factures")).to_be_visible()
        expect(listbox.get_by_role("group", name="Patients")).to_have_count(0)
        assert console_errors == []
    finally:
        page.close()


# --- EF-72: dark mode remembered per user ------------------------------------------------------


def theme(page: Page) -> str | None:
    return page.evaluate("document.documentElement.getAttribute('data-theme')")


def test_ef72_dark_mode_follows_the_user_to_another_computer(
    browser: Browser, secretary_page: Page, console_errors: list[str]
):
    doctor = _staff_account("MEDECIN", "Rania", f"Theme{_letters(4)}")
    first = new_context(browser)
    second = new_context(browser)
    try:
        page = first.new_page()
        record_console_errors(page, console_errors)
        sign_in(page, doctor)
        expect(page).to_have_url(re.compile(r"/$"))
        assert theme(page) == "light"

        page.get_by_test_id("avatar").click()
        toggle = page.get_by_role("menuitemcheckbox", name="Mode sombre")
        expect(toggle).to_have_attribute("aria-checked", "false")
        with page.expect_response(
            lambda r: r.url.endswith("/api/auth/me/preferences") and r.request.method == "PATCH"
        ) as saved:
            toggle.click()
        assert saved.value.status == 200
        assert theme(page) == "dark"

        page.reload()
        expect(page.locator("html")).to_have_attribute("data-theme", "dark")

        # Another computer: no browser preference, the server remembers the choice.
        other = second.new_page()
        record_console_errors(other, console_errors)
        sign_in(other, doctor)
        expect(other).to_have_url(re.compile(r"/$"))
        expect(other.locator("html")).to_have_attribute("data-theme", "dark")

        # Per user: the secretary still has the light theme.
        secretary_page.goto("/")
        expect(secretary_page.locator("html")).to_have_attribute("data-theme", "light")
        assert console_errors == []
    finally:
        first.close()
        second.close()

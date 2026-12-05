"""Journal d’audit (T-44): the Responsable reads, filters and exports the log; the secretary
has no tile and the address is refused (EF-58, EF-59, §3.2 « Lire le journal d’audit »).
Fictitious accounts only.
"""

import re
from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import Account, open_page, signed_in_context

AUDIT = re.compile(r"/apps/audit(\?.*)?$")


@pytest.fixture(scope="module")
def manager_context(browser: Browser, manager_account: Account) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, manager_account)


@pytest.fixture
def manager_page(manager_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(manager_context, console_errors)


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


def test_ef59_manager_reads_filters_and_exports_the_audit_log(
    manager_page: Page, console_errors: list[str]
):
    page = manager_page
    page.goto("/")
    page.get_by_role("link", name="Journal d’audit").click()
    expect(page).to_have_url(AUDIT)
    table = page.get_by_role("table", name="Événements du journal d’audit")
    expect(table).to_be_visible()
    # The sign-in of this Responsable is in the log (EF-57).
    expect(table.get_by_role("row").filter(has_text="Connexion réussie").first).to_be_visible()
    expect(page.get_by_test_id("audit-read-only")).to_be_visible()

    page.get_by_label("Action", exact=True).select_option("login.success")
    page.get_by_role("button", name="Appliquer les filtres").click()
    expect(page).to_have_url(re.compile(r"/apps/audit\?.*action=login\.success"))
    rows = table.locator("tbody tr")
    expect(rows.first).to_contain_text("Connexion réussie")
    expect(rows.filter(has_not_text="Connexion réussie")).to_have_count(0)

    with page.expect_download() as download:
        page.get_by_role("button", name="Exporter en CSV").click()
    assert re.fullmatch(r"journal-audit-\d{8}-\d{6}\.csv", download.value.suggested_filename)
    expect(page.get_by_text("Journal d’audit exporté")).to_be_visible()

    page.get_by_role("button", name="Effacer les filtres").click()
    expect(page).not_to_have_url(re.compile(r"action="))
    assert console_errors == []


def test_ef59_secretary_has_no_audit_tile(secretary_page: Page, console_errors: list[str]):
    page = secretary_page
    page.goto("/")
    expect(page).to_have_url(re.compile(r"/$"))
    expect(page.get_by_role("link", name="Patients")).to_be_visible()
    expect(page.get_by_role("link", name="Journal d’audit")).to_have_count(0)
    page.goto("/apps/audit")
    expect(page).to_have_url(re.compile(r"/403$"))
    expect(page.get_by_role("heading", name="Accès refusé")).to_be_visible()
    assert console_errors == []

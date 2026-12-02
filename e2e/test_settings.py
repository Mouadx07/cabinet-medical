"""Paramètres app (T-24): the Responsable sets opening hours, finds the preloaded holidays,
cannot delete an act already used; a secretary cannot open Paramètres.

EF-45 (an act in use is deactivated, not deleted), EF-60 (hours and breaks, Moroccan public
holidays preloaded), EF-61 (appointment types), §3.2 / D-02 (Paramètres is Responsable only).
"""

import re
import secrets
from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import Account, open_page, signed_in_context


@pytest.fixture(scope="module")
def manager_context(browser: Browser, manager_account: Account) -> Iterator[BrowserContext]:
    """The Responsable, signed in once for the module: the login is limited per IP (10/min)."""
    yield from signed_in_context(browser, manager_account)


@pytest.fixture
def manager_page(manager_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(manager_context, console_errors)


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


def open_settings(page: Page, menu: str | None = None) -> None:
    """From the launcher of the signed-in Responsable, opens Paramètres (and `menu`)."""
    page.goto("/")
    expect(page).to_have_url(re.compile(r"/$"))
    page.get_by_role("link", name="Paramètres").click()
    expect(page).to_have_url(re.compile(r"/apps/settings$"))
    if menu:
        page.get_by_role("link", name=menu, exact=True).first.click()


def test_ef60_manager_sets_opening_hours(manager_page: Page, console_errors: list[str]):
    page = manager_page
    open_settings(page, "Horaires")
    expect(page).to_have_url(re.compile(r"/apps/settings/horaires$"))
    expect(page.get_by_role("heading", name="Horaires d’ouverture")).to_be_visible()

    monday = page.get_by_test_id("open-0")
    if not monday.is_checked():
        monday.check()
    page.locator("#hours-0-start").fill("09:00")
    page.locator("#hours-0-end").fill("09:00")
    page.locator("#hours-0-break_start").fill("13:00")
    page.locator("#hours-0-break_end").fill("14:00")
    page.get_by_role("button", name="Enregistrer les horaires").click()

    # §11 « Fin > début »: the error is shown under the field, which gets the focus.
    expect(
        page.get_by_text("L’heure de fermeture doit être après l’heure d’ouverture.")
    ).to_be_visible()
    expect(page.locator("#hours-0-end")).to_be_focused()

    page.locator("#hours-0-end").fill("18:00")
    page.get_by_role("button", name="Enregistrer les horaires").click()
    expect(page.get_by_text("Horaires d’ouverture enregistrés.")).to_be_visible()

    page.reload()
    expect(page.locator("#hours-0-end")).to_have_value("18:00")
    expect(page.locator("#hours-0-break_start")).to_have_value("13:00")
    assert console_errors == []


def test_ef60_holidays_are_preloaded(manager_page: Page, console_errors: list[str]):
    page = manager_page
    open_settings(page, "Fermetures")
    search = page.get_by_test_id("search-input")
    search.fill("Wahda")
    search.press("Enter")
    rows = page.locator("tbody tr")
    expect(rows).to_have_count(2)  # 31 October 2026 and 2027
    expect(rows.first).to_contain_text("Aïd Al Wahda")
    expect(rows.first).to_contain_text("Jour férié")
    expect(rows.first).to_contain_text("31/10/2026")
    expect(rows.first).to_contain_text("Tout le cabinet")
    assert console_errors == []


def test_ef45_act_in_use_cannot_be_deleted(manager_page: Page, console_errors: list[str]):
    page = manager_page
    code = f"E2E{secrets.token_hex(2).upper()}"
    open_settings(page, "Actes")
    page.get_by_role("link", name="Nouvel acte").first.click()
    page.get_by_label("Code").fill(code)
    page.get_by_label("Libellé").fill("Bilan de test")
    page.get_by_label("Tarif (MAD)").fill("250,00")
    page.get_by_role("button", name="Créer l’acte").click()
    expect(page.get_by_text(f"Acte « {code} — Bilan de test » créé.")).to_be_visible()
    act_url = page.url

    # EF-61: a type that uses the act as its default act.
    page.get_by_role("link", name="Types de rendez-vous", exact=True).first.click()
    page.get_by_role("link", name="Nouveau type").first.click()
    page.get_by_label("Libellé").fill(f"Bilan {code}")
    page.get_by_label("Durée par défaut (min)").fill("45")
    page.get_by_label("Acte par défaut").select_option(label=f"{code} — Bilan de test")
    page.get_by_role("button", name="Créer le type").click()
    expect(page.get_by_text(f"Type de rendez-vous « Bilan {code} » créé.")).to_be_visible()

    # EF-45: the used act is refused, with the advice to deactivate it.
    page.goto(act_url)
    page.get_by_test_id("act-delete").click()
    expect(page.get_by_test_id("action-body")).to_contain_text(f"{code} — Bilan de test")
    page.get_by_test_id("action-confirm").click()
    expect(page.get_by_text(re.compile("ne peut pas être supprimé"))).to_be_visible()
    expect(page).to_have_url(act_url)
    # Chromium logs the expected 409 of the refused deletion; nothing else may fail.
    assert [error for error in console_errors if "status of 409" not in error] == []


def test_d02_secretary_cannot_open_settings(secretary_page: Page, console_errors: list[str]):
    page = secretary_page
    page.goto("/")
    expect(page).to_have_url(re.compile(r"/$"))
    expect(page.get_by_role("link", name="Paramètres")).to_have_count(0)
    page.goto("/apps/settings/actes")
    expect(page).to_have_url(re.compile(r"/403$"))
    expect(page.get_by_role("heading", name="Accès refusé")).to_be_visible()
    assert console_errors == []

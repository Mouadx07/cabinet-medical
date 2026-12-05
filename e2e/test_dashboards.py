"""Tableaux de bord (T-43): each role opens its own dashboard from the launcher.

EF-52 (secretary: the day, no filter), EF-53 (doctor: own activity over a period, no doctor
filter), EF-54 (Responsable: period and doctor filters, 12-month graph, CSV export), EF-55 (the
formula of an indicator on hover and on keyboard focus), EF-56 / D-02 (Administrateur: system
health). Works from 768 px without horizontal scrolling. Fictitious accounts only.
"""

import re
import secrets
from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, BrowserContext, Page, expect

from conftest import Account, _staff_account, open_page, signed_in_context

DASHBOARDS = re.compile(r"/apps/dashboards(\?.*)?$")


@pytest.fixture(scope="module")
def doctor_context(browser: Browser) -> Iterator[BrowserContext]:
    doctor = _staff_account("MEDECIN", "Hind", f"Tab{secrets.token_hex(2)}")
    yield from signed_in_context(browser, doctor)


@pytest.fixture(scope="module")
def manager_context(browser: Browser, manager_account: Account) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, manager_account)


@pytest.fixture(scope="module")
def admin_context(browser: Browser, admin_account: Account) -> Iterator[BrowserContext]:
    yield from signed_in_context(browser, admin_account)


@pytest.fixture
def secretary_page(secretary_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(secretary_context, console_errors)


@pytest.fixture
def doctor_page(doctor_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(doctor_context, console_errors)


@pytest.fixture
def manager_page(manager_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(manager_context, console_errors)


@pytest.fixture
def admin_page(admin_context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    yield from open_page(admin_context, console_errors)


def open_dashboards(page: Page) -> None:
    """From the launcher, opens the Tableaux de bord app."""
    page.goto("/")
    expect(page).to_have_url(re.compile(r"/$"))
    page.get_by_role("link", name="Tableaux de bord").click()
    expect(page).to_have_url(DASHBOARDS)


def assert_no_horizontal_scroll(page: Page) -> None:
    """At 768 px nothing overflows. The charts follow the new width on their next
    ResizeObserver callback, so the check waits for the reflow (5 s at most) instead of
    reading the width once."""
    page.set_viewport_size({"width": 768, "height": 1024})
    page.wait_for_function(
        "() => document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        timeout=5_000,
    )


def test_ef52_ef55_secretary_sees_the_day_with_formulas(
    secretary_page: Page, console_errors: list[str]
):
    page = secretary_page
    open_dashboards(page)
    expect(page.get_by_role("heading", name="Activité du jour")).to_be_visible()
    cards = page.get_by_test_id("kpi-card")
    expect(cards).to_have_count(5)
    expect(page.get_by_test_id("dashboard-filters")).to_have_count(0)
    expect(page.get_by_test_id("dashboard-export")).to_have_count(0)
    expect(page.get_by_test_id("breakdown-graph")).to_be_visible()

    # EF-55: the formula on hover.
    first = cards.first
    first.hover()
    expect(first.get_by_role("tooltip")).to_contain_text("hors « Annulé »")
    assert_no_horizontal_scroll(page)
    assert console_errors == []


def test_ef53_doctor_sees_own_activity_over_a_period(doctor_page: Page, console_errors: list[str]):
    page = doctor_page
    open_dashboards(page)
    expect(page.get_by_role("heading", name="Mon activité")).to_be_visible()
    expect(page.get_by_test_id("kpi-card")).to_have_count(3)
    expect(page.get_by_label("Médecin", exact=True)).to_have_count(0)
    expect(page.get_by_test_id("dashboard-export")).to_have_count(0)

    page.get_by_label("Période", exact=True).select_option("30d")
    page.get_by_role("button", name="Appliquer les filtres").click()
    expect(page).to_have_url(re.compile(r"/apps/dashboards\?period=30d$"))
    expect(page.get_by_test_id("dashboard-scope")).to_contain_text("30 derniers jours")
    assert console_errors == []


def test_ef54_ef55_manager_filters_graphs_and_exports(
    manager_page: Page, console_errors: list[str]
):
    page = manager_page
    open_dashboards(page)
    expect(page.get_by_role("heading", name="Pilotage du cabinet")).to_be_visible()
    expect(page.get_by_test_id("kpi-card")).to_have_count(8)
    expect(page.get_by_test_id("dashboard-scope")).to_contain_text("Mois en cours")

    # EF-55: the formula on keyboard focus of the « i » button.
    page.get_by_role("button", name="Formule de l’indicateur « Taux d’absence »").focus()
    expect(page.get_by_role("tooltip").filter(has_text="Absents")).to_be_visible()

    # Odoo-like graph view: bar / line / pie switch.
    trend = page.get_by_test_id("trend-graph")
    expect(trend.get_by_role("heading", name="Évolution mensuelle sur 12 mois")).to_be_visible()
    pie = trend.get_by_role("button", name="Secteurs")
    pie.click()
    expect(pie).to_have_attribute("aria-pressed", "true")

    # A custom period ending before it starts is refused under the field.
    page.get_by_label("Période", exact=True).select_option("custom")
    page.get_by_label("Du", exact=True).fill("2026-11-30")
    page.get_by_label("Au", exact=True).fill("2026-11-01")
    page.get_by_role("button", name="Appliquer les filtres").click()
    expect(page.get_by_text("La date de fin doit suivre la date de début.")).to_be_visible()
    expect(page.get_by_label("Au", exact=True)).to_be_focused()

    page.get_by_label("Période", exact=True).select_option("year")
    page.get_by_role("button", name="Appliquer les filtres").click()
    expect(page).to_have_url(re.compile(r"\?period=year$"))
    expect(page.get_by_test_id("dashboard-scope")).to_contain_text("Année en cours")

    with page.expect_download() as download:
        page.get_by_role("button", name="Exporter en CSV").click()
    name = download.value.suggested_filename
    assert re.fullmatch(r"indicateurs-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv", name)
    expect(page.get_by_text("Indicateurs exportés")).to_be_visible()
    assert_no_horizontal_scroll(page)
    assert console_errors == []


def test_ef56_admin_sees_the_system_health(admin_page: Page, console_errors: list[str]):
    page = admin_page
    open_dashboards(page)
    expect(page.get_by_role("heading", name="Santé du système")).to_be_visible()
    table = page.get_by_role("table")
    for service in ("API", "Ollama"):
        expect(table.get_by_text(service, exact=True)).to_be_visible()
    expect(page.get_by_test_id("health-version")).not_to_be_empty()
    expect(page.get_by_test_id("kpi-card")).to_have_count(0)
    page.get_by_role("button", name="Actualiser l’état").click()
    expect(page.get_by_test_id("health-checked")).to_be_visible()
    assert_no_horizontal_scroll(page)
    assert console_errors == []

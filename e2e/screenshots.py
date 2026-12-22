"""Screenshots of the user guide (T-60, L-11): `make screenshots`.

Signs in with each seeded demo account (Annexe B, password `DEMO_PASSWORD` of `.env`, a
documented demo value, not a secret) and saves the main screens of each role to
`docs/guide/img/` at 1440 x 900 px. The stack must run with fresh demo data:

    make up && make seed && make train-noshow && make screenshots

Not a test (pytest does not collect it). Fictitious seed data only: no real patient appears.
"""

from __future__ import annotations

import os
import re
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "guide" / "img"
BASE_URL = os.environ.get("E2E_BASE_URL", "https://localhost").rstrip("/")
VIEWPORT = {"width": 1440, "height": 900}
DETAIL = r"/[0-9a-f-]{36}$"


def demo_password() -> str:
    """`DEMO_PASSWORD` from the environment, else from `.env` (created by `make env`)."""
    value = os.environ.get("DEMO_PASSWORD")
    if value:
        return value
    env = ROOT / ".env"
    if env.is_file():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("DEMO_PASSWORD="):
                return line.split("=", 1)[1].strip()
    sys.exit("screenshots : DEMO_PASSWORD introuvable (lancer `make env` puis `make seed`).")


def settle(page: Page) -> None:
    """Wait until the screen shows its data: no request in flight, no skeleton left."""
    page.wait_for_load_state("networkidle")
    expect(page.locator("[aria-busy='true']")).to_have_count(0, timeout=15_000)
    page.wait_for_timeout(400)  # end of the entry animations (cahier §9.5, ≤ 200 ms)


def shot(page: Page, name: str) -> None:
    settle(page)
    page.screenshot(path=OUT / f"{name}.png")
    print(f"  {name}.png")


def visit(page: Page, path: str, name: str) -> None:
    page.goto(path)
    shot(page, name)


def open_first_row(page: Page, path: str, name: str) -> None:
    """Open the first record of a list view, then capture its form view."""
    page.goto(path)
    settle(page)
    links = page.locator("tbody tr a[href]")  # grouped lists start with a group row
    (links.first if links.count() else page.locator("tbody tr").first).click()
    expect(page).to_have_url(re.compile(DETAIL))
    shot(page, name)


def open_patient_invoice(page: Page, last_name: str, name: str) -> None:
    """Open the first invoice of a patient: find the patient, then filter the invoice list on
    them (`?patient=`; the invoice search box only matches invoice numbers)."""
    page.goto("/apps/patients")
    settle(page)
    box = page.get_by_label("Rechercher un patient")
    box.fill(last_name)
    box.press("Enter")
    settle(page)
    page.locator("tbody tr").filter(has_text=last_name).first.click()
    expect(page).to_have_url(re.compile(DETAIL))
    patient_id = page.url.rstrip("/").rsplit("/", 1)[1]
    page.goto(f"/apps/billing?patient={patient_id}")
    settle(page)
    page.locator("tbody tr a[href]").first.click()
    expect(page).to_have_url(re.compile(DETAIL))
    shot(page, name)


@dataclass(frozen=True)
class Role:
    slug: str
    email: str
    screens: tuple[Callable[[Page, str], None], ...]


def _visit(path: str, suffix: str) -> Callable[[Page, str], None]:
    return lambda page, prefix: visit(page, path, f"{prefix}-{suffix}")


def _first(path: str, suffix: str) -> Callable[[Page, str], None]:
    return lambda page, prefix: open_first_row(page, path, f"{prefix}-{suffix}")


ROLES = (
    Role(
        "10-medecin",
        "dr.benali@medicab.test",
        (
            _visit("/", "lanceur"),
            _visit("/apps/agenda", "agenda"),
            _visit("/apps/waiting-room", "salle-attente"),
            _first("/apps/patients", "dossier-patient"),
            _first("/apps/consultations", "consultation"),
            _first("/apps/prescriptions", "ordonnance"),
        ),
    ),
    Role(
        "20-secretaire",
        "secretariat@medicab.test",
        (
            _visit("/", "lanceur"),
            _visit("/apps/patients", "patients"),
            _visit("/apps/agenda", "agenda"),
            _visit("/apps/waiting-room", "salle-attente"),
            _visit("/apps/billing", "facturation"),
            # A CNSS patient of the seed, so the AMO simulation shows a reimbursed part.
            lambda page, prefix: open_patient_invoice(page, "Ait Ouahi", f"{prefix}-facture"),
        ),
    ),
    Role(
        "30-responsable",
        "responsable@medicab.test",
        (
            _visit("/", "lanceur"),
            _visit("/apps/dashboards", "tableau-de-bord"),
            _visit("/apps/billing/cloture", "cloture-caisse"),
            _visit("/apps/settings", "parametres"),
        ),
    ),
    Role(
        "40-admin",
        "admin@medicab.test",
        (
            _visit("/", "lanceur"),
            _visit("/apps/users", "utilisateurs"),
            _visit("/apps/audit", "journal-audit"),
            _visit("/apps/dashboards", "etat-systeme"),
        ),
    ),
)


def sign_in(page: Page, email: str, password: str) -> None:
    page.goto("/login")
    page.get_by_label("Adresse e-mail").fill(email)
    page.get_by_label("Mot de passe", exact=True).fill(password)
    page.get_by_label("Mot de passe", exact=True).press("Enter")
    expect(page).to_have_url(re.compile(r"/$"))


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    password = demo_password()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        context = browser.new_context(
            base_url=BASE_URL,
            viewport=VIEWPORT,
            ignore_https_errors=True,
            locale="fr-FR",
            color_scheme="light",
        )
        page = context.new_page()
        print("Captures -> docs/guide/img/")
        visit(page, "/login", "01-connexion")
        context.close()
        for role in ROLES:
            context = browser.new_context(
                base_url=BASE_URL,
                viewport=VIEWPORT,
                ignore_https_errors=True,
                locale="fr-FR",
                color_scheme="light",
            )
            page = context.new_page()
            sign_in(page, role.email, password)
            for screen in role.screens:
                screen(page, role.slug)
            context.close()
        browser.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

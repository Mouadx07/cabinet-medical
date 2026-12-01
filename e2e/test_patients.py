"""Patients app (T-23): duplicate warning at creation and merge of two files.

EF-12 (creation), EF-13 / RG-05 (close files listed before saving, « Créer quand même » only
with a justification), RG-07 (file number), EF-16 (merge with explicit confirmation; the
absorbed file stays, read only, and points to the kept one). Fictitious data, unique per run.
"""

import re
import secrets
from dataclasses import dataclass

from playwright.sync_api import Page, expect

from conftest import Account

FILE_URL = re.compile(r"/apps/patients/[0-9a-f-]{36}$")
FILE_NUMBER = re.compile(r"P-\d{4}-\d{5}")


@dataclass(frozen=True)
class File:
    url: str
    number: str


def unique_last_name(prefix: str) -> str:
    """Letters only, unique per run, so a search finds just this test's files."""
    letters = "".join(secrets.choice("bcdfghjklmnpqrstvwxz") for _ in range(8))
    return f"{prefix}{letters}".capitalize()


def sign_in(page: Page, account: Account) -> None:
    page.goto("/login")
    page.get_by_label("Adresse e-mail").fill(account.email)
    page.get_by_label("Mot de passe", exact=True).fill(account.password)
    page.get_by_role("button", name="Se connecter").click()
    expect(page).to_have_url(re.compile(r"/$"))


def open_new_patient(page: Page) -> None:
    page.goto("/apps/patients")
    page.get_by_role("link", name="Nouveau patient").first.click()
    expect(page).to_have_url(re.compile(r"/apps/patients/new$"))


def fill_identity(page: Page, last_name: str, first_name: str, birth_date: str) -> None:
    page.get_by_label("Nom", exact=True).fill(last_name)
    page.get_by_label("Prénom").fill(first_name)
    page.get_by_label("Sexe").select_option("M")
    page.get_by_label("Date de naissance").fill(birth_date)
    page.get_by_label("Téléphone", exact=True).fill("07 70 18 93 21")


def current_file(page: Page) -> File:
    expect(page).to_have_url(FILE_URL)
    number = page.get_by_test_id("patient-file-number")
    expect(number).to_have_text(FILE_NUMBER)
    return File(page.url, number.inner_text().strip())


def create_patient(page: Page, last_name: str, first_name: str, birth_date: str) -> File:
    open_new_patient(page)
    fill_identity(page, last_name, first_name, birth_date)
    page.get_by_role("button", name="Enregistrer le patient").click()
    expect(page.get_by_text(f"Fiche de {first_name} {last_name} créée")).to_be_visible()
    return current_file(page)


def test_ef13_rg05_duplicate_flow(
    page: Page, secretary_account: Account, console_errors: list[str]
):
    sign_in(page, secretary_account)
    last_name = unique_last_name("Idrissi")
    first = create_patient(page, last_name, "Omar", "1975-06-02")

    # Same name + first name + birth date: the close file is listed before anything is saved.
    open_new_patient(page)
    fill_identity(page, last_name.upper(), "omar", "1975-06-02")
    page.get_by_role("button", name="Enregistrer le patient").click()
    dialog = page.get_by_role("alertdialog")
    expect(dialog).to_contain_text("Fiches proches trouvées")
    expect(dialog.get_by_test_id("duplicate-candidate")).to_have_count(1)
    expect(dialog.get_by_test_id("duplicate-candidate")).to_contain_text(first.number)
    expect(
        dialog.get_by_role("link", name=re.compile(f"Ouvrir la fiche .*{first.number}"))
    ).to_be_visible()

    # « Créer quand même » needs a justification (RG-05).
    dialog.get_by_role("button", name="Créer quand même").click()
    expect(dialog).to_contain_text("Indiquez pourquoi il ne s’agit pas de la même personne.")
    expect(dialog.get_by_label("Pourquoi s’agit-il d’une autre personne ?")).to_be_focused()
    dialog.get_by_label("Pourquoi s’agit-il d’une autre personne ?").fill(
        "Homonyme : autre adresse et autre médecin traitant."
    )
    dialog.get_by_role("button", name="Créer quand même").click()

    expect(page.get_by_role("alertdialog")).to_have_count(0)
    second = current_file(page)
    assert second.number != first.number
    assert second.url != first.url
    assert console_errors == []


def test_ef16_merge_flow(page: Page, secretary_account: Account, console_errors: list[str]):
    sign_in(page, secretary_account)
    last_name = unique_last_name("Fassi")
    duplicate = create_patient(page, last_name, "Nadia", "1995-04-11")
    kept = create_patient(page, last_name, "Nadia", "1995-04-12")  # birth date typo: no warning

    # From the kept file, « Fusionner un doublon » opens the wizard with this file first.
    page.get_by_test_id("merge-action").click()
    expect(page).to_have_url(re.compile(r"/apps/patients/doublons\?keep="))
    expect(page.get_by_test_id("merge-slot-0")).to_contain_text(kept.number)

    second = page.get_by_test_id("merge-slot-1")
    second.get_by_test_id("merge-search-1").fill(last_name)
    second.get_by_test_id("merge-search-submit-1").click()
    second.get_by_role("button", name=re.compile(f"Choisir .*{duplicate.number}")).click()
    expect(second).to_contain_text(duplicate.number)
    expect(page.get_by_test_id("merge-keep-0")).to_be_checked()

    page.get_by_test_id("merge-submit").click()
    dialog = page.get_by_role("alertdialog")
    expect(dialog).to_contain_text(f"La fiche {duplicate.number}")
    expect(dialog).to_contain_text(f"dans la fiche {kept.number}")
    dialog.get_by_label("Je confirme qu’il s’agit de la même personne.").check()
    dialog.get_by_test_id("merge-confirm").click()

    expect(
        page.get_by_text(f"Fiche {duplicate.number} fusionnée dans {kept.number}.")
    ).to_be_visible()
    expect(page).to_have_url(kept.url)

    # The absorbed file stays, read only, and points to the kept one (RG-27, EF-16).
    page.goto(duplicate.url)
    expect(page.get_by_test_id("merged-banner")).to_be_visible()
    expect(page.get_by_test_id("merged-link")).to_contain_text(kept.number)
    expect(page.get_by_test_id("form-save")).to_have_count(0)
    page.get_by_test_id("merged-link").click()
    expect(page).to_have_url(kept.url)
    assert console_errors == []

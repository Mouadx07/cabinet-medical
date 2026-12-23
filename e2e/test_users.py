"""Users app (T-21): an administrator creates a doctor; a doctor cannot open Users.

EF-08 (creation with a temporary password to change at first sign-in, D-39), EF-11 (list),
§3.2 (Utilisateurs is Admin only), D-19 (forced password change), D-69 (several roles).
"""

import re

from playwright.sync_api import Page, expect

from conftest import Account, random_password, sign_in, unique_email


def create_doctor(page: Page, admin: Account) -> Account:
    """Signs in as `admin` and creates a doctor through the Users form."""
    doctor = Account(unique_email("medecin"), random_password())
    sign_in(page, admin)
    expect(page).to_have_url(re.compile(r"/$"))
    page.get_by_role("link", name="Utilisateurs").click()
    expect(page).to_have_url(re.compile(r"/apps/users$"))
    page.get_by_role("link", name="Nouvel utilisateur").first.click()
    expect(page).to_have_url(re.compile(r"/apps/users/new$"))

    page.get_by_label("Nom", exact=True).fill("Alaoui")
    page.get_by_label("Prénom").fill("Yasmine")
    page.get_by_label("Adresse e-mail").fill(doctor.email)
    page.get_by_role("checkbox", name="Médecin").check()
    page.get_by_label("Mot de passe provisoire").fill(doctor.password)
    page.get_by_role("button", name="Créer le compte").click()

    expect(page.get_by_text("Compte de Yasmine Alaoui créé.")).to_be_visible()
    expect(page).to_have_url(re.compile(r"/apps/users/[0-9a-f-]{36}$"))
    expect(page.get_by_test_id("user-role")).to_contain_text("Médecin")
    expect(page.get_by_test_id("user-role")).to_contain_text("mot de passe provisoire à changer")
    return doctor


def test_ef08_admin_creates_a_doctor(page: Page, admin_account: Account, console_errors: list[str]):
    doctor = create_doctor(page, admin_account)

    # EF-11: the new account is found by its e-mail in the list, as an active doctor.
    page.get_by_role("link", name="Utilisateurs", exact=True).first.click()
    search = page.get_by_test_id("search-input")
    search.fill(doctor.email)
    search.press("Enter")
    row = page.locator("tbody tr")
    expect(row).to_have_count(1)
    expect(row).to_contain_text("Yasmine Alaoui")
    expect(row).to_contain_text("Médecin")
    expect(row).to_contain_text("Actif")
    assert console_errors == []


def test_ef08_doctor_cannot_open_users(
    page: Page, admin_account: Account, console_errors: list[str]
):
    doctor = create_doctor(page, admin_account)
    page.get_by_test_id("avatar").click()
    page.get_by_test_id("logout").click()
    expect(page).to_have_url(re.compile(r"/login$"))

    # D-19: the temporary password must be changed first.
    sign_in(page, doctor)
    expect(page).to_have_url(re.compile(r"/changer-mot-de-passe$"))
    new_password = random_password()
    page.get_by_label("Mot de passe actuel").fill(doctor.password)
    page.get_by_label("Nouveau mot de passe", exact=True).fill(new_password)
    page.get_by_label("Confirmer le nouveau mot de passe").fill(new_password)
    page.get_by_role("button", name="Enregistrer le mot de passe").click()
    expect(page).to_have_url(re.compile(r"/$"))

    # §3.2: no Utilisateurs tile for a doctor, and the URL itself is refused.
    expect(page.get_by_role("link", name="Patients")).to_be_visible()
    expect(page.get_by_role("link", name="Utilisateurs")).to_have_count(0)
    page.goto("/apps/users")
    expect(page).to_have_url(re.compile(r"/403$"))
    expect(page.get_by_role("heading", name="Accès refusé")).to_be_visible()
    assert console_errors == []


def test_d69_admin_gives_a_second_role_and_the_doctor_gets_both_sets_of_apps(
    page: Page, admin_account: Account, console_errors: list[str]
):
    doctor = create_doctor(page, admin_account)
    page.get_by_test_id("change-roles").click()
    dialog = page.get_by_role("dialog")
    # A doctor is never also a secretary: disabled, and the reason shows on keyboard focus.
    secretary = dialog.get_by_role("checkbox", name="Secrétaire")
    expect(secretary).to_have_attribute("aria-disabled", "true")
    secretary.focus()
    expect(dialog.get_by_role("tooltip")).to_contain_text("ne se cumulent pas")
    dialog.get_by_role("checkbox", name="Responsable du cabinet").check()
    dialog.get_by_test_id("roles-confirm").click()
    expect(page.get_by_test_id("user-role")).to_contain_text("Médecin + Responsable du cabinet")

    page.get_by_test_id("avatar").click()
    page.get_by_test_id("logout").click()
    sign_in(page, doctor)
    expect(page).to_have_url(re.compile(r"/changer-mot-de-passe$"))
    new_password = random_password()
    page.get_by_label("Mot de passe actuel").fill(doctor.password)
    page.get_by_label("Nouveau mot de passe", exact=True).fill(new_password)
    page.get_by_label("Confirmer le nouveau mot de passe").fill(new_password)
    page.get_by_role("button", name="Enregistrer le mot de passe").click()
    expect(page).to_have_url(re.compile(r"/$"))

    # The union of both roles' apps, and both dashboards.
    for app in ("Patients", "Consultations", "Journal d’audit", "Paramètres"):
        expect(page.locator("a[data-app]").filter(has_text=app)).to_have_count(1)
    page.goto("/apps/dashboards")
    page.get_by_test_id("dashboard-kinds").get_by_role("button").last.click()
    expect(page).to_have_url(re.compile(r"dashboard=manager"))
    expect(page.get_by_test_id("dashboard-export")).to_be_visible()
    assert console_errors == []

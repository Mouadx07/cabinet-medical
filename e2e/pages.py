"""Page objects of the role journeys (T-47): one class per screen, only the steps the journeys
use. The selectors are the user-facing ones (roles, labels, French texts) or the stable
`data-testid`s of the view kit."""

import re
from dataclasses import dataclass

from playwright.sync_api import Locator, Page, expect

from conftest import Account

HOME = re.compile(r"/$")
FORBIDDEN = re.compile(r"/403$")
WORKSPACE = re.compile(r"/apps/consultations/[0-9a-f-]{36}$")
PRESCRIPTION = re.compile(r"/apps/prescriptions/[0-9a-f-]{36}$")
USER = re.compile(r"/apps/users/[0-9a-f-]{36}$")

#: Launcher tiles, in the launcher's order (frontend APP_IDS, cahier §9.3).
ALL_APPS = (
    "Patients",
    "Agenda",
    "Salle d’attente",
    "Consultations",
    "Ordonnances",
    "Facturation",
    "Tableaux de bord",
    "Journal d’audit",
    "Utilisateurs",
    "Paramètres",
)


@dataclass
class LoginPage:
    page: Page

    def sign_in_with_keyboard(self, account: Account) -> None:
        """ENF-19: the whole form with the keyboard only — the e-mail field has the focus on
        arrival, Tab moves to the password, Enter submits."""
        self.page.goto("/login")
        email = self.page.get_by_label("Adresse e-mail")
        email.focus()
        self.page.keyboard.type(account.email)
        self.page.keyboard.press("Tab")
        expect(self.page.get_by_label("Mot de passe", exact=True)).to_be_focused()
        self.page.keyboard.type(account.password)
        self.page.keyboard.press("Enter")
        expect(self.page).to_have_url(HOME)


@dataclass
class Launcher:
    page: Page

    def open(self) -> "Launcher":
        self.page.goto("/")
        expect(self.page).to_have_url(HOME)
        return self

    def expect_exactly(self, apps: tuple[str, ...]) -> None:
        """CA-01: the role sees its own apps and no other one (cahier §3.2)."""
        for app in ALL_APPS:
            tile = self.page.get_by_role("link", name=app, exact=True)
            if app in apps:
                expect(tile).to_be_visible()
            else:
                expect(tile).to_have_count(0)

    def go(self, app: str, url: re.Pattern[str]) -> None:
        self.page.get_by_role("link", name=app, exact=True).click()
        expect(self.page).to_have_url(url)

    def expect_forbidden(self, path: str) -> None:
        """The URL of an app of another role ends on the 403 page."""
        self.page.goto(path)
        expect(self.page).to_have_url(FORBIDDEN)
        expect(self.page.get_by_role("heading", name="Accès refusé")).to_be_visible()


@dataclass
class AgendaPage:
    page: Page

    def open(self, doctor_id: str, day: str) -> None:
        self.page.goto(f"/apps/agenda?mode=day&date={day}&doctor={doctor_id}")
        expect(self.page.get_by_test_id("calendar-title")).to_be_visible()
        expect(self.page.get_by_test_id("calendar-skeleton")).to_have_count(0)

    def book(self, *, last_name: str, doctor_id: str, type_option: str, time: str) -> None:
        """EF-26 with the updated Agenda (5 Dec 2026): « Nouveau rendez-vous » window."""
        self.page.get_by_test_id("new").click()
        form = self.page.get_by_test_id("appointment-form")
        form.get_by_test_id("patient-search").fill(last_name)
        form.get_by_test_id("patient-result").first.click()
        form.get_by_label("Médecin").select_option(doctor_id)
        form.get_by_label("Type").select_option(label=type_option)
        form.get_by_label("Heure").fill(time)
        form.get_by_test_id("form-submit").click()
        expect(form).to_have_count(0)

    def item(self, name: str) -> Locator:
        return self.page.locator(f'[data-testid="calendar-item"][aria-label^="{name},"]')


@dataclass
class WaitingRoomPage:
    page: Page

    def open(self, doctor_id: str) -> None:
        self.page.goto(f"/apps/waiting-room?doctor={doctor_id}")
        expect(self.page.get_by_role("heading", name="Salle d’attente", level=1)).to_be_visible()
        expect(self.page.get_by_test_id("kanban-board")).to_be_visible()

    def card(self, column: str, name: str) -> Locator:
        return self.page.locator(f'[data-column="{column}"] [data-card-id]').filter(has_text=name)

    def mark_arrived(self, name: str) -> None:
        self.card("confirmed", name).get_by_role("button", name="Marquer arrivé").click()
        expect(
            self.page.get_by_role("alert").get_by_text(f"Arrivée de {name} enregistrée.")
        ).to_be_visible()
        expect(self.card("arrived", name)).to_have_count(1)

    def call(self, name: str) -> None:
        """EF-31: « Appeler » opens the consultation workspace."""
        self.card("arrived", name).get_by_role("button", name="Appeler").click()
        expect(self.page).to_have_url(WORKSPACE)


@dataclass
class ConsultationPage:
    page: Page

    @property
    def assistant(self) -> Locator:
        return self.page.get_by_role("complementary", name="Assistant IA")

    def expect_draft(self) -> None:
        expect(self.page.get_by_role("list", name="Statut de la consultation")).to_contain_text(
            "Brouillon"
        )
        expect(self.page.get_by_test_id("finalized-banner")).to_have_count(0)

    def wait_for_autosave(self) -> None:
        expect(self.page.get_by_test_id("save-indicator")).to_contain_text(
            re.compile(r"Enregistré à \d{2}:\d{2}"), timeout=15_000
        )

    def generate_draft(self) -> None:
        self.assistant.get_by_role("button", name="Générer le brouillon").click()

    def finalize(self, patient: str) -> None:
        self.page.get_by_role("button", name="Finaliser", exact=True).click()
        dialog = self.page.get_by_role("alertdialog", name="Finaliser la consultation ?")
        dialog.get_by_role("button", name="Finaliser la consultation").click()
        expect(
            self.page.get_by_role("alert").get_by_text(f"Consultation de {patient} finalisée.")
        ).to_be_visible()
        expect(self.page.get_by_test_id("finalized-banner")).to_be_visible()


@dataclass
class PrescriptionPage:
    page: Page

    def add_line(self, search: str, option: str, posology: str, days: str) -> None:
        self.page.get_by_role("button", name="Ajouter une ligne").click()
        self.page.get_by_role("combobox", name="Médicament").press_sequentially(search)
        self.page.get_by_role("option", name=re.compile(rf"^{re.escape(option)}")).click()
        self.page.get_by_test_id("line-posology").fill(posology)
        self.page.get_by_test_id("line-duration").fill(days)

    def validate(self, patient: str) -> None:
        """RG-17: validation numbers and locks the prescription."""
        self.page.get_by_role("button", name="Valider l’ordonnance").first.click()
        confirm = self.page.get_by_role("alertdialog", name="Valider l’ordonnance ?")
        expect(confirm).to_contain_text(patient)
        confirm.get_by_test_id("validate-confirm").click()
        expect(self.page.get_by_test_id("prescription-title")).to_have_text(
            re.compile(r"^Ordonnance ORD-\d{4}-\d{5}$")
        )
        expect(self.page.get_by_test_id("validated-banner")).to_be_visible()


@dataclass
class UsersPage:
    page: Page

    def create(
        self, *, last_name: str, first_name: str, email: str, roles: list[str], password: str
    ):
        self.page.get_by_role("link", name="Nouvel utilisateur").first.click()
        self.page.get_by_label("Nom", exact=True).fill(last_name)
        self.page.get_by_label("Prénom").fill(first_name)
        self.page.get_by_label("Adresse e-mail").fill(email)
        for role in roles:
            self.page.get_by_role("checkbox", name=role).check()
        self.page.get_by_label("Mot de passe provisoire").fill(password)
        self.page.get_by_role("button", name="Créer le compte").click()
        expect(self.page.get_by_text(f"Compte de {first_name} {last_name} créé.")).to_be_visible()
        expect(self.page).to_have_url(USER)

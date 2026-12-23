"""Playwright fixtures for the end-to-end tests (cahier §13.1).

The stack must already run (`make up`). E2E_BASE_URL selects the target, default
https://localhost. The certificate is self-signed or from mkcert (D-27), hence
`ignore_https_errors`.
"""

import json
import os
import re
import secrets
import shlex
import subprocess
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from playwright.sync_api import (
    Browser,
    BrowserContext,
    ConsoleMessage,
    Page,
    Playwright,
    expect,
    sync_playwright,
)

BASE_URL = os.environ.get("E2E_BASE_URL", "https://localhost").rstrip("/")
# Command that reaches the running stack (bootstrap accounts until the seed of T-25).
COMPOSE = shlex.split(os.environ.get("E2E_COMPOSE", "docker compose"))
REPO_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Account:
    email: str
    password: str


def random_password() -> str:
    """A throwaway test password generated for this run (RG-03: long, not a common one)."""
    return f"E2e-{secrets.token_urlsafe(18)}"


#: Every test account address handed out in this run, purged at the end of the run.
_RUN_EMAILS: list[str] = []


def unique_email(prefix: str) -> str:
    email = f"{prefix}-{secrets.token_hex(4)}@e2e.medicab.test"
    _RUN_EMAILS.append(email)
    return email


@pytest.fixture(scope="session", autouse=True)
def purge_run_accounts() -> Iterator[None]:
    """Teardown: the accounts this run created do not pile up in the database. Only this run's
    addresses are passed (a parallel run keeps its own), and the command only ever matches
    test accounts: an account nothing refers to is deleted, the others are deactivated (RG-27;
    the audit log is never touched, RG-28). Autouse and session-scoped: torn down last."""
    yield
    if not _RUN_EMAILS:
        return
    subprocess.run(  # noqa: S603 - fixed argv, no shell; the addresses are generated here
        [
            *COMPOSE,
            "exec",
            "-T",
            "backend",
            "python",
            "manage.py",
            "purge_test_accounts",
            *[arg for email in _RUN_EMAILS for arg in ("--email", email)],
        ],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
    )


@pytest.fixture(scope="session")
def admin_account() -> Account:
    """A fresh technical administrator, created with `createsuperuser` in the backend
    container (no password change forced). Fictitious, unique per run."""
    account = Account(unique_email("admin"), random_password())
    subprocess.run(  # noqa: S603 - fixed argv, no shell; the values are generated here
        [
            *COMPOSE,
            "exec",
            "-T",
            "-e",
            f"DJANGO_SUPERUSER_PASSWORD={account.password}",
            "backend",
            "python",
            "manage.py",
            "createsuperuser",
            "--noinput",
            "--email",
            account.email,
            "--first_name",
            "Admin",
            "--last_name",
            "E2E",
        ],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
    )
    return account


#: Creates one staff account from environment variables (no value is put in the code).
_CREATE_STAFF = (
    "import os\n"
    "from accounts.models import User\n"
    "User.objects.create_user(\n"
    "    os.environ['E2E_EMAIL'], os.environ['E2E_PASSWORD'], roles=[os.environ['E2E_ROLE']],\n"
    "    first_name=os.environ['E2E_FIRST_NAME'], last_name=os.environ['E2E_LAST_NAME'],\n"
    ")\n"
)


def _staff_account(role: str, first_name: str, last_name: str) -> Account:
    """A fresh active account of `role` (no password change forced), created in the backend
    container. Fictitious, unique per run (bootstrap until the seed of T-25)."""
    account = Account(unique_email(role.lower()), random_password())
    env = {
        "E2E_EMAIL": account.email,
        "E2E_PASSWORD": account.password,
        "E2E_ROLE": role,
        "E2E_FIRST_NAME": first_name,
        "E2E_LAST_NAME": last_name,
    }
    subprocess.run(  # noqa: S603 - fixed argv, no shell; the values are generated here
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
            _CREATE_STAFF,
        ],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
    )
    return account


def run_backend_script(script: str, env: dict[str, str]) -> dict[str, Any]:
    """Runs `script` with `manage.py shell` in the backend container, `env` as its
    environment (no value is put in the code), and returns the JSON object it prints last.
    On failure the container's traceback is shown."""
    try:
        result = subprocess.run(  # noqa: S603 - fixed argv, no shell; values generated here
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
                script,
            ],
            cwd=REPO_ROOT,
            check=True,
            capture_output=True,
            text=True,
        )
    except subprocess.CalledProcessError as exc:
        print(exc.stderr)
        raise
    data: dict[str, Any] = json.loads(result.stdout.strip().splitlines()[-1])
    return data


@pytest.fixture(scope="session")
def secretary_account() -> Account:
    return _staff_account("SECRETAIRE", "Salma", "Idrissi")


@pytest.fixture(scope="session")
def manager_account() -> Account:
    return _staff_account("RESPONSABLE", "Nadia", "Tazi")


@pytest.fixture(scope="session")
def base_url() -> str:
    return BASE_URL


@pytest.fixture(scope="session")
def playwright() -> Iterator[Playwright]:
    with sync_playwright() as pw:
        yield pw


@pytest.fixture(scope="session")
def browser(playwright: Playwright) -> Iterator[Browser]:
    browser = playwright.chromium.launch()
    yield browser
    browser.close()


#: (status, endpoint) answers that are expected by design, not errors (see below).
_EXPECTED_FAILED_LOADS = (
    # The anonymous session check (EF-07, T-12): no refresh cookie → 401.
    (401, "/api/auth/refresh"),
    # The login throttle (ENF-05, 10/min per IP): the whole suite signs in from one IP;
    # `sign_in` waits out the 429 for its Retry-After delay and submits again.
    (429, "/api/auth/login"),
)


def _is_expected_session_check(message: ConsoleMessage) -> bool:
    """Chromium logs every 4xx as "Failed to load resource". The only exceptions allowed are
    `_EXPECTED_FAILED_LOADS`, each on its own endpoint. Any other failed request stays an
    error."""
    url = message.location.get("url", "")
    return any(
        message.text.startswith(
            f"Failed to load resource: the server responded with a status of {status}"
        )
        and url.endswith(endpoint)
        for status, endpoint in _EXPECTED_FAILED_LOADS
    )


@pytest.fixture
def console_errors() -> list[str]:
    """Browser console errors seen during the test (Definition of Done: none)."""
    return []


def new_context(browser: Browser) -> BrowserContext:
    """A browser context on the stack, in French and at the clinic's time zone."""
    return browser.new_context(
        base_url=BASE_URL,
        ignore_https_errors=True,
        locale="fr-FR",
        timezone_id="Africa/Casablanca",
    )


def record_console_errors(page: Page, console_errors: list[str]) -> None:
    """Appends every console error and uncaught exception of `page` to `console_errors`."""

    def record(message: ConsoleMessage) -> None:
        if message.type == "error" and not _is_expected_session_check(message):
            # Chromium's "Failed to load resource" text names no URL: keep it, so a failure
            # (a network error such as net::ERR_CONNECTION_CLOSED) says which request failed.
            url = message.location.get("url", "")
            console_errors.append(f"{message.text} ({url})" if url else message.text)

    page.on("console", record)
    page.on("pageerror", lambda error: console_errors.append(str(error)))


#: Sign-in attempts answered 429 by the login throttle are retried, at most this many times.
LOGIN_RETRIES = 2


def sign_in(page: Page, account: Account) -> None:
    """Fills and submits the login form. The whole suite signs in from one IP and the login is
    limited per IP (10/min, ENF-05): a 429 is waited out for its `Retry-After` delay, then the
    same form is submitted again, so the suite does not depend on how fast the modules run."""
    page.goto("/login")
    page.get_by_label("Adresse e-mail").fill(account.email)
    page.get_by_label("Mot de passe", exact=True).fill(account.password)
    for attempt in range(LOGIN_RETRIES + 1):
        with page.expect_response(
            lambda response: (
                response.url.endswith("/api/auth/login") and response.request.method == "POST"
            )
        ) as login:
            page.get_by_role("button", name="Se connecter").click()
        response = login.value
        if response.status != 429 or attempt == LOGIN_RETRIES:
            return
        page.wait_for_timeout((int(response.headers.get("retry-after", "60")) + 1) * 1000)


def signed_in_context(browser: Browser, account: Account) -> Iterator[BrowserContext]:
    """A context where `account` signed in once. The login is limited per IP (10/min,
    ENF-05) and the whole suite signs in from one address, so signed-in contexts are shared:
    each test opens its own page, and the app restores the session from the httpOnly
    refresh cookie, as after a reload (EF-07)."""
    context = new_context(browser)
    first = context.new_page()
    sign_in(first, account)
    expect(first).to_have_url(re.compile(r"/$"))
    first.close()
    yield context
    context.close()


def open_page(context: BrowserContext, console_errors: list[str]) -> Iterator[Page]:
    """A new tab of `context` for one test, its console errors recorded."""
    page = context.new_page()
    record_console_errors(page, console_errors)
    yield page
    page.close()


@pytest.fixture(scope="session")
def secretary_context(browser: Browser, secretary_account: Account) -> Iterator[BrowserContext]:
    """The secretary, signed in once for the whole run (see `signed_in_context`)."""
    yield from signed_in_context(browser, secretary_account)


@pytest.fixture
def page(browser: Browser, console_errors: list[str]) -> Iterator[Page]:
    context = new_context(browser)
    page = context.new_page()
    record_console_errors(page, console_errors)
    yield page
    context.close()

"""Playwright fixtures for the end-to-end tests (cahier §13.1).

The stack must already run (`make up`). E2E_BASE_URL selects the target, default
https://localhost. The certificate is self-signed or from mkcert (D-27), hence
`ignore_https_errors`.
"""

import os
from collections.abc import Iterator

import pytest
from playwright.sync_api import Browser, ConsoleMessage, Page, Playwright, sync_playwright

BASE_URL = os.environ.get("E2E_BASE_URL", "https://localhost").rstrip("/")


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


def _is_expected_session_check(message: ConsoleMessage) -> bool:
    """Chromium logs every 4xx as "Failed to load resource". The one exception allowed:
    the anonymous session check (EF-07, T-12) — `POST /api/auth/refresh` answers 401 when
    there is no refresh cookie, by design. Any other failed request stays an error."""
    return message.text.startswith(
        "Failed to load resource: the server responded with a status of 401"
    ) and message.location.get("url", "").endswith("/api/auth/refresh")


@pytest.fixture
def console_errors() -> list[str]:
    """Browser console errors seen during the test (Definition of Done: none)."""
    return []


@pytest.fixture
def page(browser: Browser, console_errors: list[str]) -> Iterator[Page]:
    context = browser.new_context(
        base_url=BASE_URL,
        ignore_https_errors=True,
        locale="fr-FR",
        timezone_id="Africa/Casablanca",
    )
    page = context.new_page()

    def record(message: ConsoleMessage) -> None:
        if message.type == "error" and not _is_expected_session_check(message):
            console_errors.append(message.text)

    page.on("console", record)
    page.on("pageerror", lambda error: console_errors.append(str(error)))
    yield page
    context.close()

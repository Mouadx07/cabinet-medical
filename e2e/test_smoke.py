"""Smoke test of the full Docker stack, run by CI after `make up` (T-06, CA-07).

The role journeys, the Ollama outage and the axe-core checks are in test_journeys,
test_ai_resilience and test_accessibility (T-47).
"""

import re

from playwright.sync_api import Page, expect


def test_ca07_stack_serves_the_app_over_https(page: Page, base_url: str, console_errors: list[str]):
    response = page.goto("/")

    assert response is not None
    assert response.ok
    assert page.url.startswith("https://")
    # EF-07 (T-12): without a session the launcher sends the visitor to the login page.
    expect(page).to_have_url(re.compile(r"/login$"))
    expect(page).to_have_title("Connexion · MediCAB")
    expect(page.get_by_role("heading", level=1, name="Connexion à MediCAB")).to_be_visible()
    assert console_errors == []


def test_enf29_login_calls_health_through_generated_client(page: Page, console_errors: list[str]):
    with page.expect_response(lambda r: r.url.endswith("/api/health")) as health:
        page.goto("/login")

    assert health.value.status == 200
    assert health.value.json()["status"] == "ok"
    expect(page.get_by_role("heading", name="Connexion à MediCAB")).to_be_visible()
    expect(page.get_by_role("alert")).to_have_count(0)
    assert console_errors == []

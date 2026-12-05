"""Security headers and Content-Security-Policy of the real stack (ENF-02, ENF-03, T-48).

Every e2e test already fails on a browser console error, and Chromium logs each CSP
violation as one: these tests check the headers themselves and the violation events.
"""

import re

from playwright.sync_api import BrowserContext, Page, expect

from conftest import record_console_errors

#: Records the `securitypolicyviolation` events of the page (injected by Playwright, before any
#: page script, and not subject to the page's CSP).
_RECORD_VIOLATIONS = """
window.__cspViolations = [];
document.addEventListener('securitypolicyviolation', (event) => {
  window.__cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
});
"""


def _directives(csp: str) -> dict[str, list[str]]:
    parts = [d.split() for d in csp.split(";") if d.strip()]
    return {d[0]: d[1:] for d in parts}


def test_enf03_app_sends_every_security_header_and_a_strict_csp(page: Page):
    response = page.goto("/login")

    assert response is not None
    headers = response.headers
    assert headers["strict-transport-security"] == "max-age=31536000"
    assert headers["x-content-type-options"] == "nosniff"
    assert headers["x-frame-options"] == "DENY"
    assert headers["referrer-policy"] == "same-origin"
    assert "camera=()" in headers["permissions-policy"]
    csp = _directives(headers["content-security-policy"])
    assert csp["script-src"] == ["'self'"]
    assert csp["object-src"] == ["'none'"]
    assert csp["frame-ancestors"] == ["'none'"]


def test_enf03_api_answers_with_a_deny_all_csp_and_one_copy_of_each_header(page: Page):
    response = page.request.get("/api/health")

    assert response.ok
    names = [h["name"].lower() for h in response.headers_array]
    for name in ("x-frame-options", "x-content-type-options", "referrer-policy"):
        assert names.count(name) == 1, name
    csp = _directives(response.headers["content-security-policy"])
    assert csp["default-src"] == ["'none'"]
    assert csp["frame-ancestors"] == ["'none'"]


def test_enf03_signed_in_app_runs_without_csp_violation(
    secretary_context: BrowserContext, console_errors: list[str]
):
    page = secretary_context.new_page()
    record_console_errors(page, console_errors)
    page.add_init_script(_RECORD_VIOLATIONS)
    try:
        # The launcher, the agenda (FullCalendar) and the patient list (view kit).
        for path in ("/", "/apps/agenda?mode=week", "/apps/patients"):
            page.goto(path)
            expect(page).to_have_url(re.compile(re.escape(path.split("?")[0])))
            expect(page.get_by_role("heading", name="Page introuvable")).to_have_count(0)
            page.wait_for_load_state("networkidle")
            # Fonts (e.g. FullCalendar's data: icon font) load after network idle.
            violations = page.evaluate("document.fonts.ready.then(() => window.__cspViolations)")
            assert violations == [], path
    finally:
        page.close()
    assert console_errors == []


def test_enf03_login_page_runs_without_csp_violation(page: Page, console_errors: list[str]):
    page.add_init_script(_RECORD_VIOLATIONS)

    page.goto("/login")

    expect(page.get_by_role("heading", level=1, name="Connexion à MediCAB")).to_be_visible()
    assert page.evaluate("window.__cspViolations") == []
    assert console_errors == []

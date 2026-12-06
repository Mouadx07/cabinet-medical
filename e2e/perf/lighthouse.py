"""`make lighthouse` (T-58, ENF-17, CA-11): Lighthouse CI on the running stack.

Thresholds (e2e/perf/lighthouserc.json, median of 3 runs per screen): performance ≥ 90,
accessibility ≥ 95, best practices ≥ 95. Desktop preset: the app targets 768 to 1920 px
(cahier §8.4).

Lighthouse needs a signed-in browser for the app screens, and the session is an httpOnly
refresh cookie (no business data in browser storage). So Playwright starts Chromium with a
DevTools port and a persistent profile, signs in once as the demo secretary, and Lighthouse CI
audits through that same browser (`settings.port`: chrome-launcher reuses it), while Playwright
keeps answering the browser (`pumping`):
  1. /login with the default storage reset (cold load, signed out);
  2. the app screens with `disableStorageReset` (the session cookie is kept; each SPA load
     still goes through /api/auth/refresh and the screen's API calls).
Exit code: `lhci assert`'s. Scores per screen: docs/reports/perf-lighthouse.json.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from collections.abc import Callable
from pathlib import Path

from playwright.sync_api import sync_playwright

E2E = Path(__file__).resolve().parent.parent
ROOT = E2E.parent
BASE_URL = os.environ.get("E2E_BASE_URL", "https://localhost").rstrip("/")
PORT = 9222
SECRETARY = "secretariat@medicab.test"
LHCI = E2E / "node_modules" / ".bin" / ("lhci.cmd" if os.name == "nt" else "lhci")
REPORT = ROOT / "docs" / "reports" / "perf-lighthouse.json"
SIGNED_IN_SCREENS = ("/", "/apps/patients", "{patient}", "/apps/agenda", "/apps/waiting-room")


def demo_password() -> str:
    password = os.environ.get("DEMO_PASSWORD")
    if not password:
        env = (ROOT / ".env").read_text(encoding="utf-8")
        found = re.search(r"^DEMO_PASSWORD=(.*)$", env, re.MULTILINE)
        password = found.group(1).strip() if found else ""
    if not password:
        sys.exit("DEMO_PASSWORD manquant dans .env (lancer make up, puis make seed).")
    return password


def lhci(*args: str) -> int:
    command = [str(LHCI), *args, "--config=perf/lighthouserc.json"]
    return subprocess.run(command, cwd=E2E, check=False).returncode  # noqa: S603 - fixed argv


def collect(urls: list[str], chrome: str, *, keep_storage: bool, additive: bool = False) -> None:
    # chromePath: the healthcheck wants a Chrome; it is the one already running on PORT.
    args = ["collect", f"--chromePath={chrome}", *(f"--url={url}" for url in urls)]
    if keep_storage:
        args.append("--settings.disableStorageReset=true")
    if additive:
        args.append("--additive")
    if lhci(*args) != 0:
        raise SystemExit("Lighthouse CI : la collecte a échoué.")


def sign_in(page, password: str) -> str:  # type: ignore[no-untyped-def]
    """Signs in as the demo secretary; returns the URL of a patient file."""
    page.goto(f"{BASE_URL}/login")
    page.get_by_label("Adresse e-mail").fill(SECRETARY)
    page.get_by_label("Mot de passe", exact=True).fill(password)
    page.get_by_role("button", name="Se connecter").click()
    page.wait_for_url(f"{BASE_URL}/")
    page.goto(f"{BASE_URL}/apps/patients")
    page.get_by_test_id("row-link").first.click()
    page.wait_for_url(re.compile(r".*/apps/patients/[0-9a-f-]{36}$"))
    return page.url


def pumping(page, work: Callable[[], None]) -> None:  # type: ignore[no-untyped-def]
    """Runs `work` (an lhci run) in a thread while this thread keeps Playwright's event loop
    turning: left idle, Playwright never lets the tabs Lighthouse opens start (it holds them
    until it has answered the browser), and the audit waits forever."""
    errors: list[BaseException] = []

    def target() -> None:
        try:
            work()
        except BaseException as error:
            errors.append(error)

    worker = threading.Thread(target=target)
    worker.start()
    while worker.is_alive():
        page.wait_for_timeout(200)
    worker.join()
    if errors:
        raise errors[0]


def scores() -> list[dict[str, object]]:
    manifest = json.loads((E2E / "perf" / "out" / "lighthouse" / "manifest.json").read_text())
    return [
        {"url": run["url"].replace(BASE_URL, ""), **run["summary"]}
        for run in manifest
        if run["isRepresentativeRun"]
    ]


def main() -> int:
    if not LHCI.exists():
        sys.exit("Lighthouse CI absent : lancer make e2e-venv (npm ci dans e2e/).")
    password = demo_password()
    shutil.rmtree(E2E / ".lighthouseci", ignore_errors=True)
    shutil.rmtree(E2E / "perf" / "out" / "lighthouse", ignore_errors=True)
    with tempfile.TemporaryDirectory() as profile, sync_playwright() as playwright:
        browser = playwright.chromium.launch_persistent_context(
            profile,
            headless=True,
            ignore_https_errors=True,
            args=[f"--remote-debugging-port={PORT}", "--ignore-certificate-errors"],
        )
        try:
            chrome = playwright.chromium.executable_path
            page = browser.pages[0] if browser.pages else browser.new_page()
            pumping(page, lambda: collect([f"{BASE_URL}/login"], chrome, keep_storage=False))
            patient = sign_in(page, password)
            page.goto("about:blank")
            urls = [
                patient if screen == "{patient}" else f"{BASE_URL}{screen}"
                for screen in SIGNED_IN_SCREENS
            ]
            pumping(page, lambda: collect(urls, chrome, keep_storage=True, additive=True))
        finally:
            browser.close()
    status = lhci("assert")
    lhci("upload")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text(json.dumps(scores(), indent=2) + "\n", encoding="utf-8")
    for row in scores():
        print(f"{row['url']:<55} " + "  ".join(f"{k}={v}" for k, v in row.items() if k != "url"))
    return status


if __name__ == "__main__":
    sys.exit(main())

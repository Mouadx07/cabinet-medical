"""Accessibility helpers of the end-to-end suite (T-47).

ENF-18 / CA-12: axe-core (pinned in e2e/package.json, installed by `make e2e-venv`) checks
the WCAG 2.1 A and AA rules; a violation of impact « serious » or « critical » fails the
test. No rule is disabled and no element is excluded. ENF-20: nothing overflows the
viewport horizontally.

axe is added as a context init script: the browser injects it before the page's own scripts,
outside the page's Content-Security-Policy, which stays exactly as served.
"""

from pathlib import Path
from typing import Any

from playwright.sync_api import BrowserContext, Page, expect

AXE_SOURCE = Path(__file__).resolve().parent / "node_modules" / "axe-core" / "axe.min.js"

#: WCAG 2.1 level AA = the A and AA rules of WCAG 2.0 and 2.1 (ENF-18).
WCAG_21_AA_TAGS = ("wcag2a", "wcag2aa", "wcag21a", "wcag21aa")

#: Impacts that fail the suite (ENF-18: « 0 violation sérieuse ou critique »).
BLOCKING_IMPACTS = frozenset({"serious", "critical"})

#: Every loading skeleton of the view kit carries a test id ending in « skeleton ».
SKELETON = '[data-testid$="skeleton"]'


def install_axe(context: BrowserContext) -> None:
    """Makes `axe` available in every page of `context`."""
    if not AXE_SOURCE.is_file():
        raise RuntimeError(f"axe-core introuvable ({AXE_SOURCE}) : lancer `make e2e-venv`.")
    context.add_init_script(path=AXE_SOURCE)


def wait_until_settled(page: Page) -> None:
    """The screen is drawn: no request in flight, no skeleton, no finite animation (a fade
    or a slide) still running, so colours are read at their final value."""
    page.wait_for_load_state("networkidle")
    expect(page.locator(SKELETON)).to_have_count(0)
    page.wait_for_function(
        """() => document.getAnimations().every((a) =>
            a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity)""",
        timeout=5_000,
    )


def blocking_violations(page: Page) -> list[str]:
    """The serious and critical WCAG 2.1 AA violations of the current page, one line each:
    rule, impact, help text and the offending selectors."""
    results: dict[str, Any] = page.evaluate(
        """tags => axe.run(document, {
            runOnly: {type: 'tag', values: tags},
            resultTypes: ['violations'],
        })""",
        list(WCAG_21_AA_TAGS),
    )
    return [
        f"{violation['id']} ({violation['impact']}): {violation['help']} -> "
        + " | ".join(str(node["target"]) for node in violation["nodes"])
        for violation in results["violations"]
        if violation["impact"] in BLOCKING_IMPACTS
    ]


def assert_no_horizontal_overflow(page: Page) -> None:
    """ENF-20: the document is no wider than the viewport (charts reflow on their next
    ResizeObserver callback, hence the wait of 5 s at most)."""
    page.wait_for_function(
        "() => document.documentElement.scrollWidth <= document.documentElement.clientWidth",
        timeout=5_000,
    )

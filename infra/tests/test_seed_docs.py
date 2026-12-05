"""T-25 (Annexe B): the demo password lives in `.env.example` and the README, never in the code."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _demo_password() -> str:
    match = re.search(r"^DEMO_PASSWORD=(.*)$", (ROOT / ".env.example").read_text("utf-8"), re.M)
    assert match is not None, "DEMO_PASSWORD manque dans .env.example"
    return match.group(1).strip()


def test_annexe_b_readme_gives_the_demo_password_of_env_example() -> None:
    password = _demo_password()

    assert len(password) >= 12  # RG-03
    assert f"`{password}`" in (ROOT / "README.md").read_text("utf-8")


def test_annexe_b_demo_password_is_not_in_the_backend_code() -> None:
    password = _demo_password()

    for path in (ROOT / "backend").rglob("*.py"):
        if ".venv" in path.parts:
            continue
        assert password not in path.read_text("utf-8"), path


def test_t25_rg27_make_seed_purges_test_accounts_then_seeds() -> None:
    makefile = (ROOT / "Makefile").read_text("utf-8")

    assert re.search(
        r"^seed: env .*\n\t.* run --rm --no-deps backend python manage.py seed --reset$",
        makefile,
        re.M,
    )

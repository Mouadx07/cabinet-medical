"""scripts/init-env.sh (T-05, OBJ-08): a fresh clone starts with `make up`, secrets never reused."""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

from conftest import ROOT

SCRIPT = ROOT / "scripts" / "init-env.sh"
KEPT = "mine"  # a value already set by the user
SECRETS = ("DJANGO_SECRET_KEY", "POSTGRES_PASSWORD", "AI_SERVICE_TOKEN", "BACKUP_PASSPHRASE")

EXAMPLE = """# comment kept
DJANGO_SECRET_KEY=
DJANGO_ALLOWED_HOSTS=localhost
API_DOCS_ENABLED=
POSTGRES_PASSWORD=
AI_SERVICE_TOKEN=
BACKUP_PASSPHRASE=
"""


def _sh() -> str:
    found = shutil.which("sh")
    if found is None:  # pragma: no cover - Git Bash / POSIX shell is a documented prerequisite
        pytest.fail("sh introuvable : installer Git Bash (README, prérequis).")
    return found


def _run(tmp_path: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(  # noqa: S603 - fixed arguments, test only
        [_sh(), SCRIPT.as_posix(), ".env.example", ".env"],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )


def _values(path: Path) -> dict[str, str]:
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            values[key] = value
    return values


@pytest.fixture
def workdir(tmp_path: Path) -> Path:
    (tmp_path / ".env.example").write_bytes(EXAMPLE.encode())
    return tmp_path


def test_obj08_creates_env_from_example_and_fills_every_secret(workdir: Path) -> None:
    _run(workdir)
    values = _values(workdir / ".env")
    generated = [values[key] for key in SECRETS]
    for value in generated:
        # >= 32 characters (AI_SERVICE_TOKEN, IA-01); alphanumeric so Compose never interpolates.
        assert re.fullmatch(r"[A-Za-z0-9]{64}", value)
    assert len(set(generated)) == len(generated)
    assert "# comment kept" in (workdir / ".env").read_text(encoding="utf-8")


def test_obj08_non_secret_values_are_kept_as_in_example(workdir: Path) -> None:
    _run(workdir)
    values = _values(workdir / ".env")
    assert values["API_DOCS_ENABLED"] == ""
    assert values["DJANGO_ALLOWED_HOSTS"] == "localhost"


def test_obj08_never_overwrites_a_value_already_set(workdir: Path) -> None:
    (workdir / ".env").write_bytes(b"DJANGO_SECRET_KEY=mine\nPOSTGRES_PASSWORD=\n")
    _run(workdir)
    values = _values(workdir / ".env")
    assert values["DJANGO_SECRET_KEY"] == KEPT
    assert len(values["POSTGRES_PASSWORD"]) == 64


def test_obj08_rerun_is_idempotent(workdir: Path) -> None:
    _run(workdir)
    first = (workdir / ".env").read_bytes()
    _run(workdir)
    assert (workdir / ".env").read_bytes() == first


def test_obj08_adds_keys_missing_from_existing_env(workdir: Path) -> None:
    (workdir / ".env").write_bytes(b"DJANGO_SECRET_KEY=mine")  # no final newline
    _run(workdir)
    values = _values(workdir / ".env")
    assert values["DJANGO_SECRET_KEY"] == KEPT
    assert values["DJANGO_ALLOWED_HOSTS"] == "localhost"
    assert len(values["AI_SERVICE_TOKEN"]) == 64


def test_obj08_env_with_crlf_line_endings_is_handled(workdir: Path) -> None:
    (workdir / ".env").write_bytes(b"DJANGO_SECRET_KEY=mine\r\nAI_SERVICE_TOKEN=\r\n")
    _run(workdir)
    text = (workdir / ".env").read_bytes()
    assert b"DJANGO_SECRET_KEY=mine\r\n" in text
    assert text.count(b"DJANGO_SECRET_KEY=") == 1
    token = re.search(rb"AI_SERVICE_TOKEN=([A-Za-z0-9]*)", text)
    assert token is not None and len(token.group(1)) == 64


def test_obj08_real_env_example_lists_the_required_secrets() -> None:
    keys = _values(ROOT / ".env.example")
    for key in SECRETS:
        assert key in keys and keys[key] == "", key

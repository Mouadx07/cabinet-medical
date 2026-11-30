"""Shared fixtures: the Compose files parsed as YAML, base alone and merged with dev."""

from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
NGINX = ROOT / "infra" / "nginx"


def _load(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8"))
    return data


def _merge(base: dict[str, Any], override: dict[str, Any]) -> dict[str, Any]:
    """Simplified Compose merge: mappings are merged, everything else is replaced."""
    result = dict(base)
    for key, value in override.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _merge(result[key], value)
        else:
            result[key] = value
    return result


@pytest.fixture(scope="session")
def compose() -> dict[str, Any]:
    return _load(ROOT / "compose.yaml")


@pytest.fixture(scope="session")
def compose_dev(compose: dict[str, Any]) -> dict[str, Any]:
    return _merge(compose, _load(ROOT / "infra" / "compose" / "dev.yml"))


@pytest.fixture(scope="session")
def services(compose: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = compose["services"]
    return result


def read(path: Path) -> str:
    return path.read_text(encoding="utf-8")

"""T-62: the no-show model in the administrator's system health (EF-56, EF-74, D-65 (6))."""

from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from predictions import services

pytestmark = pytest.mark.django_db

URL = "/api/dashboards/system-health"
NO_MODEL = {"available": False, "message": "Aucun modèle entraîné"}


def _health() -> dict[str, Any]:
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=Role.ADMIN))
    response = api.get(URL)
    assert response.status_code == 200
    return response.json()


def test_ef56_system_health_reports_noshow_model(published: dict[str, Any]) -> None:
    model = _health()["noshow_model"]

    assert model["available"] is True
    assert model["version"] == published["version"]
    assert model["trained_at"].startswith(published["trained_at"][:19])
    assert model["auc"] == published["auc"]
    assert model["baseline_auc"] == published["baseline_auc"]
    assert model["model_kind"] == published["model_kind"]


def test_ef56_system_health_without_model_says_aucun_modele_entraine() -> None:
    assert _health()["noshow_model"] == NO_MODEL


def test_ef56_system_health_with_missing_model_file_never_fails(published: dict[str, Any]) -> None:
    (services.model_dir() / published["model_file"]).unlink()

    assert _health()["noshow_model"] == NO_MODEL


def test_ef56_system_health_survives_a_crashing_model_status(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def crash() -> dict[str, Any]:
        raise RuntimeError("boom")

    monkeypatch.setattr(services, "model_status", crash)

    assert _health()["noshow_model"] == NO_MODEL

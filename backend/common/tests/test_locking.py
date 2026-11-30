"""RG-26 / D-23: versioned records; a write based on a stale version is refused (HTTP 409)."""

import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from accounts.tests.factories import UserFactory
from common.locking import StaleVersionError, update_with_version
from tests_support.factories import GadgetFactory
from tests_support.models import Gadget

GADGETS_URL = "/api/_test/gadgets"


@pytest.mark.django_db
def test_rg26_base_model_has_uuid_audit_fields_and_version_1(auth_client, user):
    response = auth_client.post(GADGETS_URL, {"name": "Tensiomètre"}, format="json")

    assert response.status_code == 201
    body = response.json()
    assert body["version"] == 1
    gadget = Gadget.objects.get(pk=body["id"])
    assert isinstance(gadget.pk, uuid.UUID)
    assert gadget.created_by == user
    assert gadget.updated_by == user
    assert gadget.created_at is not None
    assert gadget.updated_at is not None


@pytest.mark.django_db
def test_rg26_create_ignores_client_supplied_version(auth_client):
    response = auth_client.post(GADGETS_URL, {"name": "Otoscope", "version": 7}, format="json")

    assert response.status_code == 201
    assert response.json()["version"] == 1


@pytest.mark.django_db
def test_rg26_update_with_current_version_increments_version_and_sets_updated_by(auth_client, user):
    gadget = GadgetFactory.create(name="Avant")

    response = auth_client.patch(
        f"{GADGETS_URL}/{gadget.pk}", {"name": "Après", "version": 1}, format="json"
    )

    assert response.status_code == 200
    assert response.json()["version"] == 2
    gadget.refresh_from_db()
    assert gadget.name == "Après"
    assert gadget.version == 2
    assert gadget.updated_by == user


@pytest.mark.django_db
def test_rg26_update_without_version_returns_400(auth_client):
    gadget = GadgetFactory.create(name="Avant")

    response = auth_client.patch(f"{GADGETS_URL}/{gadget.pk}", {"name": "Après"}, format="json")

    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert response.json()["fields"] == {"version": ["Ce champ est obligatoire."]}
    gadget.refresh_from_db()
    assert gadget.name == "Avant"


@pytest.mark.django_db
def test_rg26_stale_version_returns_409_with_modified_by_and_modified_at(api_client):
    karim = UserFactory.create(first_name="Karim", last_name="Alaoui")
    salma = UserFactory.create(first_name="Salma", last_name="Bennani")
    gadget = GadgetFactory.create(name="Original")
    update_with_version(gadget, 1, karim, name="Version de Karim")
    # Stored in UTC, shown in Casablanca time (RG-29). The offset comes from tzdata (Morocco
    # changes it around Ramadan), so the expected value is computed, on a date where the
    # offset is non-zero so the conversion is really exercised.
    stored = datetime(2026, 6, 1, 13, 5, tzinfo=UTC)
    local = stored.astimezone(ZoneInfo("Africa/Casablanca"))
    assert local.utcoffset() != timedelta(0)
    Gadget.objects.filter(pk=gadget.pk).update(updated_at=stored)
    api_client.force_authenticate(salma)

    response = api_client.patch(
        f"{GADGETS_URL}/{gadget.pk}", {"name": "Version de Salma", "version": 1}, format="json"
    )

    assert response.status_code == 409
    assert response.json() == {
        "code": "stale_version",
        "message": f"Modifié par Karim Alaoui à {local:%H:%M}",
        "fields": {},
        "modified_by": "Karim Alaoui",
        "modified_at": local.isoformat(),
    }
    gadget.refresh_from_db()
    assert gadget.name == "Version de Karim"
    assert gadget.version == 2


@pytest.mark.django_db
def test_rg26_stale_version_without_known_author_uses_generic_name(auth_client):
    gadget = GadgetFactory.create()
    Gadget.objects.filter(pk=gadget.pk).update(version=3)

    response = auth_client.patch(
        f"{GADGETS_URL}/{gadget.pk}", {"name": "X", "version": 2}, format="json"
    )

    assert response.status_code == 409
    assert response.json()["modified_by"] == "un autre utilisateur"
    assert response.json()["message"].startswith("Modifié par un autre utilisateur à ")


@pytest.mark.django_db
def test_rg26_second_update_with_same_version_is_rejected():
    first, second = UserFactory.create(), UserFactory.create()
    gadget = GadgetFactory.create(name="Original")

    update_with_version(gadget, 1, first, name="Premier")
    with pytest.raises(StaleVersionError) as excinfo:
        update_with_version(gadget, 1, second, name="Second")

    assert excinfo.value.current.updated_by == first
    gadget.refresh_from_db()
    assert gadget.name == "Premier"
    assert gadget.version == 2

"""RG-30, D-10, D-11: fields a role may not see are absent from the JSON, not null."""

import importlib
import pkgutil
from collections.abc import Iterable
from pathlib import Path
from types import SimpleNamespace

import pytest
from django.apps import apps
from django.conf import settings
from rest_framework import serializers
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.clinical import CLINICAL_FIELDS, NON_CLINICAL_FIELDS
from common.errors import MESSAGES
from common.serializers import RoleFilteredFieldsMixin
from tests_support.factories import MemoFactory, PersonFactory
from tests_support.models import Memo
from tests_support.views import EmbeddedPersonSerializer, MemoSerializer

NON_DOCTORS = [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN]


def _context(user) -> dict:
    return {"request": SimpleNamespace(user=user)}


@pytest.mark.django_db
@pytest.mark.parametrize("role", NON_DOCTORS)
def test_rg30_clinical_fields_absent_for_non_doctors(role):
    memo = MemoFactory.create()

    data = MemoSerializer(memo, context=_context(UserFactory.create(role=role))).data

    assert "diagnosis" not in data
    assert data["title"] == memo.title


@pytest.mark.django_db
def test_rg30_clinical_fields_present_for_doctor():
    memo = MemoFactory.create(diagnosis="Angine")

    data = MemoSerializer(memo, context=_context(UserFactory.create(role=Role.MEDECIN))).data

    assert data["diagnosis"] == "Angine"


@pytest.mark.django_db
def test_rg30_without_request_clinical_fields_are_absent():
    assert "diagnosis" not in MemoSerializer(MemoFactory.create()).data


@pytest.mark.django_db
def test_enf29_schema_documents_the_doctor_view_and_runtime_still_trims():
    from drf_spectacular.generators import SchemaGenerator

    schema = SchemaGenerator().get_schema(request=None, public=True)
    allergy = schema["components"]["schemas"]["Allergy"]["properties"]

    assert {"substance", "dci_or_class", "type", "reaction", "severity"} <= set(allergy)
    secretary = _context(UserFactory.create(role=Role.SECRETAIRE))
    assert "diagnosis" not in MemoSerializer(MemoFactory.create(), context=secretary).data


@pytest.mark.django_db
def test_rg30_secretary_api_response_has_no_clinical_key():
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    memo = MemoFactory.create()
    client = APIClient()
    client.force_authenticate(secretary)

    body = client.get(f"/api/_test/agenda-memos/{memo.pk}").json()

    assert "diagnosis" not in body
    assert body["title"] == memo.title


@pytest.mark.django_db
def test_rg30_non_doctor_writing_clinical_field_gets_403():
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    memo = MemoFactory.create(diagnosis="Angine")
    client = APIClient()
    client.force_authenticate(secretary)

    response = client.patch(
        f"/api/_test/agenda-memos/{memo.pk}",
        {"title": "Revue", "diagnosis": "Grippe", "version": 1},
        format="json",
    )

    assert response.status_code == 403
    assert response.json() == {
        "code": "permission_denied",
        "message": MESSAGES["permission_denied"],
        "fields": {},
    }
    memo.refresh_from_db()
    assert (memo.title, memo.diagnosis, memo.version) != ("Revue", "Grippe", 2)
    assert memo.diagnosis == "Angine"


@pytest.mark.django_db
def test_rg30_doctor_writes_clinical_field_on_own_record():
    doctor = UserFactory.create(role=Role.MEDECIN)
    memo = MemoFactory.create(doctor=doctor)
    client = APIClient()
    client.force_authenticate(doctor)

    response = client.patch(
        f"/api/_test/draft-memos/{memo.pk}", {"diagnosis": "Grippe", "version": 1}, format="json"
    )

    assert response.status_code == 200
    assert response.json()["diagnosis"] == "Grippe"


@pytest.mark.django_db
def test_d10_responsable_sees_only_name_and_file_number():
    person = PersonFactory.create()
    manager = UserFactory.create(role=Role.RESPONSABLE)

    data = EmbeddedPersonSerializer(person, context=_context(manager)).data

    assert data == {
        "first_name": person.first_name,
        "last_name": person.last_name,
        "file_number": person.file_number,
    }


@pytest.mark.django_db
@pytest.mark.parametrize("role", [Role.MEDECIN, Role.SECRETAIRE])
def test_d10_whitelist_does_not_apply_to_other_roles(role):
    data = EmbeddedPersonSerializer(
        PersonFactory.create(), context=_context(UserFactory.create(role=role))
    ).data

    assert set(data) == {"id", "first_name", "last_name", "file_number", "phone"}


@pytest.mark.django_db
@pytest.mark.parametrize("other", [Role.MEDECIN, Role.SECRETAIRE])
def test_d69_d10_whitelist_is_lifted_by_a_second_role_outside_it(other):
    manager = UserFactory.create(roles=[other, Role.RESPONSABLE])

    data = EmbeddedPersonSerializer(PersonFactory.create(), context=_context(manager)).data

    assert set(data) == {"id", "first_name", "last_name", "file_number", "phone"}


@pytest.mark.django_db
def test_d69_rg30_clinical_fields_follow_the_doctor_role_only():
    memo = MemoFactory.create()
    doctor = UserFactory.create(roles=[Role.MEDECIN, Role.RESPONSABLE])
    secretary = UserFactory.create(roles=[Role.SECRETAIRE, Role.RESPONSABLE])

    assert "diagnosis" in MemoSerializer(memo, context=_context(doctor)).data
    assert "diagnosis" not in MemoSerializer(memo, context=_context(secretary)).data


# --- Registry guards (D-11) -------------------------------------------------------------------


def _load_project_modules() -> None:
    """Import every module of our apps so every serializer class is defined."""
    base = Path(settings.BASE_DIR).resolve()
    for config in apps.get_app_configs():
        if Path(config.path).resolve().parent != base or config.name == "tests_support":
            continue
        for module in pkgutil.walk_packages([config.path], prefix=f"{config.name}."):
            if ".tests" not in module.name and ".migrations" not in module.name:
                importlib.import_module(module.name)


def _all_subclasses(cls: type) -> Iterable[type]:
    sub: type
    for sub in cls.__subclasses__():
        yield sub
        yield from _all_subclasses(sub)


def serializers_missing_mixin(classes: Iterable[type]) -> list[str]:
    missing = []
    for cls in classes:
        model = getattr(getattr(cls, "Meta", None), "model", None)
        if model is None or model._meta.label_lower not in CLINICAL_FIELDS:
            continue
        if not issubclass(cls, RoleFilteredFieldsMixin):
            missing.append(f"{cls.__module__}.{cls.__qualname__}")
    return missing


def _is_production_class(cls: type) -> bool:
    module = cls.__module__
    return ".tests" not in module and not module.startswith(("tests_support", "common.tests"))


def test_rg30_every_serializer_of_a_clinical_model_uses_the_mixin():
    _load_project_modules()
    production = [
        cls for cls in _all_subclasses(serializers.ModelSerializer) if _is_production_class(cls)
    ]

    assert serializers_missing_mixin(production) == []


def test_rg30_guard_detects_a_clinical_serializer_without_the_mixin():
    class LeakyMemoSerializer(serializers.ModelSerializer):
        class Meta:
            model = Memo
            fields = ["id", "diagnosis"]

    assert serializers_missing_mixin([LeakyMemoSerializer, MemoSerializer]) == [
        f"{__name__}.test_rg30_guard_detects_a_clinical_serializer_without_the_mixin.<locals>.LeakyMemoSerializer"
    ]


def test_d11_non_clinical_fields_never_registered():
    # D-11's explicit "not clinical" list, pinned so it cannot shrink silently.
    assert NON_CLINICAL_FIELDS["scheduling.appointment"] == ("reason",)
    assert {"coverage_organism", "registration_number", "is_ald"} <= set(
        NON_CLINICAL_FIELDS["patients.patient"]
    )
    assert "lines" in NON_CLINICAL_FIELDS["billing.invoice"]
    assert "billing.invoiceline" in NON_CLINICAL_FIELDS
    for label, fields in CLINICAL_FIELDS.items():
        assert not set(fields) & set(NON_CLINICAL_FIELDS.get(label, ())), label


def test_d11_same_field_name_can_be_clinical_on_another_model(monkeypatch):
    """A consultation's reason and a prescription's lines are clinical (D-11)."""
    monkeypatch.setitem(CLINICAL_FIELDS, "consultations.consultation", ("reason", "diagnosis"))
    monkeypatch.setitem(CLINICAL_FIELDS, "documents.prescription", ("lines",))

    test_d11_non_clinical_fields_never_registered()

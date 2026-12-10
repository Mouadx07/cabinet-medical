"""T-10: the matrix mirrors cahier §3.2 exactly (D-08), and its helpers fail closed."""

from pathlib import Path
from types import SimpleNamespace

import pytest
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from rest_framework.exceptions import PermissionDenied

from accounts.models import Role
from accounts.tests.factories import UserFactory
from common.permissions import HasAction
from common.permissions_matrix import (
    MATRIX,
    Perm,
    check_action,
    is_owner,
    owner_id,
    permission_for,
    require_own,
)
from tests_support.factories import GadgetFactory, MemoFactory

CAHIER = Path(settings.BASE_DIR).parent / "docs" / "cahier-des-charges.md"
ROLE_COLUMNS = [Role.MEDECIN, Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN]
CELL_VALUES = {
    "Oui": Perm.YES,
    "Oui (tous)": Perm.YES,
    "Oui (son agenda)": Perm.OWN,
    "Lecture": Perm.READ,
    "Auteur": Perm.AUTHOR,
    "Non": Perm.NO,
}
ACTIVITY_ROW = "Tableau de bord de son activité"
SYSTEM_HEALTH_CELL = "Oui (santé technique)"


def _cahier_rows() -> list[list[str]]:
    lines = CAHIER.read_text(encoding="utf-8").splitlines()
    start = lines.index("### 3.2 Matrice des permissions")
    rows: list[list[str]] = []
    for line in lines[start + 1 :]:
        if line.startswith("#"):
            break
        if not line.startswith("|"):
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if cells[0] in ("Action", "---"):
            continue
        rows.append(cells)
    return rows


def test_t10_matrix_shape_every_action_has_all_4_roles():
    for name, action in MATRIX.items():
        assert set(action.perms) == set(Role.values), name


def test_d08_matrix_values_only_d08():
    assert {perm.value for perm in Perm} == {"yes", "no", "read", "author", "own"}
    for action in MATRIX.values():
        assert all(isinstance(perm, Perm) for perm in action.perms.values())


def test_t10_matrix_mirrors_cahier_3_2():
    rows = _cahier_rows()
    by_label = {action.label: name for name, action in MATRIX.items() if action.label}
    assert len(rows) == 22

    seen: set[str] = set()
    for label, *cells in rows:
        assert len(cells) == 4, label
        assert label in by_label, f"Ligne §3.2 sans action dans la matrice : {label!r}"
        name = by_label[label]
        seen.add(name)
        perms = MATRIX[name].perms
        for role, cell in zip(ROLE_COLUMNS, cells, strict=True):
            if label == ACTIVITY_ROW and role == Role.ADMIN:
                assert cell == SYSTEM_HEALTH_CELL
                assert perms[role] == Perm.NO
                health = MATRIX["dashboard.system_health"].perms
                assert health == {
                    Role.MEDECIN: Perm.NO,
                    Role.SECRETAIRE: Perm.NO,
                    Role.RESPONSABLE: Perm.NO,
                    Role.ADMIN: Perm.YES,
                }
                continue
            assert cell in CELL_VALUES, f"Cellule inconnue {cell!r} ({label})"
            assert perms[role] == CELL_VALUES[cell], f"{name} / {role}"

    orphans = set(MATRIX) - seen
    # Actions that are not a §3.2 row: the Admin's health dashboard and, since T-13, the
    # launcher cards + bell of every role (each item still gated by its own row); since T-62,
    # the no-show forecast (EF-74, D-65 (6)): per appointment and in aggregates.
    assert orphans == {
        "dashboard.system_health",
        "home.view",
        "prediction.noshow_view",
        "prediction.noshow_summary",
    }


def test_d15_export_record_is_doctor_only():
    assert MATRIX["patients.export_record"].perms == {
        Role.MEDECIN: Perm.YES,
        Role.SECRETAIRE: Perm.NO,
        Role.RESPONSABLE: Perm.NO,
        Role.ADMIN: Perm.NO,
    }


def test_t10_unknown_action_rejected_at_definition():
    with pytest.raises(ImproperlyConfigured):
        HasAction("patients.voir")
    with pytest.raises(ImproperlyConfigured):
        check_action("")


def test_t10_has_action_builds_a_permission_bound_to_the_action():
    assert HasAction("audit.view").fixed_action == "audit.view"


@pytest.mark.django_db
def test_t10_permission_for_anonymous_inactive_or_roleless_user_is_no():
    assert permission_for(None, "patients.view") == Perm.NO
    assert permission_for(SimpleNamespace(is_authenticated=False), "patients.view") == Perm.NO
    inactive = UserFactory.create(role=Role.MEDECIN, is_active=False)
    assert permission_for(inactive, "patients.view") == Perm.NO
    roleless = SimpleNamespace(is_authenticated=True, is_active=True, role="")
    assert permission_for(roleless, "patients.view") == Perm.NO
    assert permission_for(UserFactory.create(role=Role.MEDECIN), "patients.view") == Perm.YES


@pytest.mark.django_db
def test_t10_owner_field_is_declared_per_model_not_created_by():
    author_of_row, owning_doctor = UserFactory.create(), UserFactory.create()
    memo = MemoFactory.create(doctor=owning_doctor)
    memo.created_by = author_of_row

    assert owner_id(memo) == owning_doctor.id
    assert is_owner(owning_doctor, memo)
    assert not is_owner(author_of_row, memo)


@pytest.mark.django_db
def test_t10_model_without_owner_field_cannot_be_used_with_author_or_own():
    with pytest.raises(ImproperlyConfigured, match="permission_owner_field"):
        owner_id(GadgetFactory.create())


def test_t10_owner_field_may_be_a_plain_id_attribute():
    class Plain:
        permission_owner_field = "owner"

        def __init__(self) -> None:
            self.owner = 42

    assert owner_id(Plain()) == 42


@pytest.mark.django_db
def test_t10_require_own_scope_for_creation():
    doctor, other = UserFactory.create(role=Role.MEDECIN), UserFactory.create(role=Role.MEDECIN)
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    manager = UserFactory.create(role=Role.RESPONSABLE)

    require_own(doctor, "appointments.manage", doctor.id)  # own agenda
    require_own(secretary, "appointments.manage", other.id)  # yes: every agenda
    with pytest.raises(PermissionDenied):
        require_own(doctor, "appointments.manage", other.id)
    with pytest.raises(PermissionDenied):
        require_own(manager, "appointments.manage", doctor.id)


def test_ef74_d65_noshow_forecast_per_appointment_and_aggregates():
    """D-65 (6): Médecin and Secrétaire per appointment, the Responsable in aggregates; the
    Admin sees only the model's metadata in the system health."""
    assert MATRIX["prediction.noshow_view"].perms == {
        Role.MEDECIN: Perm.YES,
        Role.SECRETAIRE: Perm.YES,
        Role.RESPONSABLE: Perm.NO,
        Role.ADMIN: Perm.NO,
    }
    assert MATRIX["prediction.noshow_summary"].perms == {
        Role.MEDECIN: Perm.NO,
        Role.SECRETAIRE: Perm.NO,
        Role.RESPONSABLE: Perm.YES,
        Role.ADMIN: Perm.NO,
    }

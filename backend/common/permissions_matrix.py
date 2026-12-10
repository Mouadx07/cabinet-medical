"""The role x action permission matrix (cahier §3.2, §3.3, D-08).

This is the ONLY place where roles are checked.

Each action mirrors one row of the cahier table; `label` is the row text, word for word, so
`test_t10_matrix_mirrors_cahier_3_2` can compare both cell by cell. Views declare an action
name (`common.permissions.HasAction` / `MatrixPermission`); they never test a role themselves.

Values (D-08):
    yes     allowed
    no      HTTP 403
    read    safe methods only (GET, HEAD, OPTIONS)
    author  only the doctor who owns the record (model's `permission_owner_field`)
    own     scope limited to the user's own resources (e.g. a doctor's own agenda)
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Any

from django.core.exceptions import ImproperlyConfigured
from rest_framework.exceptions import PermissionDenied

from accounts.models import Role


class Perm(StrEnum):
    YES = "yes"
    NO = "no"
    READ = "read"
    AUTHOR = "author"
    OWN = "own"


@dataclass(frozen=True)
class Action:
    label: str | None  # §3.2 row text; None for actions that are not a row of their own
    perms: dict[Role, Perm]


def _row(
    label: str | None, medecin: Perm, secretaire: Perm, responsable: Perm, admin: Perm
) -> Action:
    return Action(
        label,
        {
            Role.MEDECIN: medecin,
            Role.SECRETAIRE: secretaire,
            Role.RESPONSABLE: responsable,
            Role.ADMIN: admin,
        },
    )


Y, N, R, A, OW = Perm.YES, Perm.NO, Perm.READ, Perm.AUTHOR, Perm.OWN

# Columns: Médecin, Secrétaire, Responsable, Admin. technique.
MATRIX: dict[str, Action] = {
    "patients.view": _row("Voir et rechercher les patients (données administratives)", Y, Y, N, N),
    "patients.manage": _row("Créer, modifier, archiver une fiche patient", Y, Y, N, N),
    "patients.merge": _row("Fusionner deux fiches en doublon", Y, Y, N, N),
    "records.view_clinical": _row(
        "Lire le dossier clinique (antécédents, allergies, consultations, documents)", Y, N, N, N
    ),
    "records.edit_history": _row("Modifier antécédents et allergies", Y, N, N, N),
    "consultations.create": _row("Créer une consultation", Y, N, N, N),
    "clinical_drafts.edit": _row(
        "Modifier un brouillon de consultation ou d’ordonnance", A, N, N, N
    ),
    "clinical_documents.finalize": _row(
        "Finaliser une consultation, valider une ordonnance, émettre un certificat", A, N, N, N
    ),
    "clinical_documents.amend": _row("Ajouter un avenant à un document finalisé", A, N, N, N),
    "ai.use": _row("Utiliser l’assistant IA", Y, N, N, N),
    "agenda.view": _row("Voir l’agenda", Y, Y, R, N),
    "appointments.manage": _row("Créer, déplacer, annuler un rendez-vous", OW, Y, N, N),
    "waiting_room.manage": _row("Gérer la salle d’attente (arrivée, appel)", Y, Y, N, N),
    "billing.manage": _row("Créer une facture, enregistrer un paiement", Y, Y, N, N),
    "billing.issue_credit_note": _row("Émettre un avoir (annulation de facture)", Y, N, Y, N),
    "billing.view": _row("Voir les factures et paiements", Y, Y, R, N),
    "dashboard.financial": _row("Tableau de bord financier complet", N, N, Y, N),
    # §3.2 row "Tableau de bord de son activité": the Admin cell reads "Oui (santé technique)",
    # i.e. the administrator's dashboard is the technical health one, not an activity dashboard.
    "dashboard.own_activity": _row("Tableau de bord de son activité", Y, Y, Y, N),
    "dashboard.system_health": _row(None, N, N, N, Y),
    # Not a §3.2 row (T-13, D-04, D-42): the launcher "Aujourd’hui" cards, the systray bell,
    # the Ctrl+K search (EF-69) and the user's own theme (EF-72). Every role reaches the
    # endpoints; each card, notification or search section is further gated by the matrix
    # action of the data it shows (dashboards.services, dashboards.search_services).
    "home.view": _row(None, Y, Y, Y, Y),
    "settings.manage": _row(
        "Gérer actes, tarifs, horaires, congés, en-tête des documents", N, N, Y, N
    ),
    "accounts.manage": _row("Créer, modifier, désactiver un compte ; changer un rôle", N, N, N, Y),
    "audit.view": _row("Lire le journal d’audit", N, N, R, R),
    # Not §3.2 rows (EF-74, D-65 (6), T-62): the no-show forecast per appointment for the
    # doctor and the secretary, aggregates for the manager; the administrator sees only the
    # model's metadata in the system health (dashboard.system_health).
    "prediction.noshow_view": _row(None, Y, Y, N, N),
    "prediction.noshow_summary": _row(None, N, N, Y, N),
    "patients.export_record": _row(
        "Exporter le dossier d’un patient (droit d’accès, loi 09-08)", Y, N, N, N
    ),  # D-15
}


def check_action(action: str) -> str:
    """Fail at definition time on a typo: an unknown action would silently deny everything."""
    if action not in MATRIX:
        raise ImproperlyConfigured(f"Unknown permission action: {action!r}")
    return action


def permission_for(user: Any, action: str) -> Perm:
    """The user's permission for `action`. Anonymous, inactive or role-less users get `no`."""
    if not getattr(user, "is_authenticated", False) or not getattr(user, "is_active", False):
        return Perm.NO
    role: Any = getattr(user, "role", None)
    return MATRIX[check_action(action)].perms.get(role, Perm.NO)


def owner_id(obj: Any) -> Any:
    """Id of the user who owns `obj` for `author`/`own` checks.

    Each model names its owner explicitly with `permission_owner_field` (e.g. "doctor" on a
    consultation or a prescription). There is no fallback to `created_by`: a model without
    the attribute cannot be used with an author/own action.
    """
    field = getattr(type(obj), "permission_owner_field", None)
    if not field:
        raise ImproperlyConfigured(
            f"{type(obj).__name__} must define `permission_owner_field` for author/own checks."
        )
    return getattr(obj, f"{field}_id", None) if hasattr(obj, f"{field}_id") else getattr(obj, field)


def is_owner(user: Any, obj: Any) -> bool:
    return owner_id(obj) == getattr(user, "id", None)


def require_own(user: Any, action: str, resource_owner_id: Any) -> None:
    """For writes without an object yet (e.g. creating an appointment on a doctor's agenda):
    a user whose permission is `own` may only act on their own resources."""
    perm = permission_for(user, action)
    if perm == Perm.YES or (perm == Perm.OWN and resource_owner_id == user.id):
        return
    raise PermissionDenied()


def require_author(user: Any, action: str, resource_owner_id: Any) -> None:
    """For writes that create an object under another one (e.g. a prescription in a
    consultation): a user whose permission is `author` may only act under their own."""
    perm = permission_for(user, action)
    if perm == Perm.YES or (perm == Perm.AUTHOR and resource_owner_id == user.id):
        return
    raise PermissionDenied()

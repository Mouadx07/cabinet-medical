"""Account administration (EF-08 → EF-11, RG-02, RG-03, RG-04, D-14, D-39, D-40).

Every write is version-checked (RG-26) and audited (EF-57). Views stay thin and call these
functions; the Admin-only access is declared by the views (`accounts.manage`, §3.2).
"""

from typing import Any

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from rest_framework.exceptions import ValidationError
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from accounts.models import Role, Theme, User, UserPreference, normalize_email_address
from audit.models import AuditAction, AuditResult
from audit.services import log
from common.errors import BusinessRuleError
from common.locking import update_with_version

EMAIL_TAKEN = "Un compte existe déjà avec cette adresse e-mail."
OWN_ACCOUNT_FORBIDDEN = (
    "Vous ne pouvez ni désactiver votre propre compte ni modifier votre propre rôle."
)
ALREADY_INACTIVE = "Ce compte est déjà désactivé."
ALREADY_ACTIVE = "Ce compte est déjà actif."
LAST_ACTIVE_ADMIN = (
    "Ce compte est le dernier administrateur actif : il ne peut être ni désactivé "
    "ni changer de rôle."
)

EDITABLE_FIELDS = ("email", "first_name", "last_name", "phone")


def _ensure_email_free(email: str, *, exclude: User | None = None) -> str:
    email = normalize_email_address(email)
    taken = User.objects.filter(email__iexact=email)
    if exclude is not None:
        taken = taken.exclude(pk=exclude.pk)
    if taken.exists():
        raise ValidationError({"email": [EMAIL_TAKEN]})
    return email


def _validate_password(password: str, user: User) -> None:
    """RG-03: 12 characters, not a common password, not one of the last 3 (D-34)."""
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise ValidationError({"password": list(exc.messages)}) from exc


def create_user(
    actor: User,
    *,
    email: str,
    first_name: str,
    last_name: str,
    role: str,
    password: str,
    phone: str = "",
) -> User:
    """EF-08: the administrator types a temporary password (D-39) the user must change.

    The server never generates nor returns a password, and the audit event never holds it.
    """
    user = User(
        email=_ensure_email_free(email),
        first_name=first_name,
        last_name=last_name,
        phone=phone,
        role=role,
        is_active=True,
        must_change_password=True,
        created_by=actor,
        updated_by=actor,
    )
    _validate_password(password, user)
    user.set_password(password)
    try:
        with transaction.atomic():
            user.save()
            log(actor, AuditAction.USER_CREATE, user, AuditResult.SUCCESS, {"role": role})
    except IntegrityError as exc:  # concurrent creation with the same e-mail
        raise ValidationError({"email": [EMAIL_TAKEN]}) from exc
    return user


def update_user(actor: User, user: User, version: int, **fields: Any) -> User:
    """Administrative fields only; the role and the status have their own actions."""
    changes = {name: value for name, value in fields.items() if name in EDITABLE_FIELDS}
    if "email" in changes:
        changes["email"] = _ensure_email_free(changes["email"], exclude=user)
    try:
        return update_with_version(
            user, version, actor, audit_action=AuditAction.USER_UPDATE, **changes
        )
    except IntegrityError as exc:
        raise ValidationError({"email": [EMAIL_TAKEN]}) from exc


def _guard_admin_change(actor: User, target: User) -> None:
    """RG-04 extended by D-14, checked inside the caller's transaction.

    The active administrators are locked (`select_for_update`) before counting, so two
    administrators deactivating each other at the same time cannot leave none.
    """
    if target.pk == actor.pk:
        raise BusinessRuleError("own_account_forbidden", OWN_ACCOUNT_FORBIDDEN)
    active_admins = list(
        User.objects.select_for_update()
        .filter(role=Role.ADMIN, is_active=True)
        .values_list("pk", flat=True)
    )
    if target.pk in active_admins and len(active_admins) <= 1:
        raise BusinessRuleError("last_active_admin", LAST_ACTIVE_ADMIN)


def change_role(actor: User, user: User, version: int, role: str) -> User:
    """EF-10: applied from the next request (the role is read from the database on every
    request, never from the token); audited with the old and the new role."""
    with transaction.atomic():
        _guard_admin_change(actor, user)
        return update_with_version(
            user, version, actor, audit_action=AuditAction.USER_ROLE_CHANGE, role=role
        )


def revoke_tokens(user: User) -> int:
    """RG-02: blacklist every refresh token issued to the user. Returns how many were new."""
    pending = OutstandingToken.objects.filter(user=user, blacklistedtoken__isnull=True)
    created = BlacklistedToken.objects.bulk_create(
        [BlacklistedToken(token=token) for token in pending], ignore_conflicts=True
    )
    return len(created)


def deactivate_user(actor: User, user: User, version: int) -> User:
    """EF-09 / RG-02: immediate effect. Access tokens stop working at once (the user is
    loaded and checked active on every request); refresh tokens are blacklisted. Nothing is
    deleted: the account and its history are kept (RG-27)."""
    with transaction.atomic():
        if not user.is_active:
            raise BusinessRuleError("already_inactive", ALREADY_INACTIVE)
        _guard_admin_change(actor, user)
        user = update_with_version(
            user, version, actor, audit_action=AuditAction.USER_DEACTIVATE, is_active=False
        )
        revoke_tokens(user)
    return user


def reactivate_user(actor: User, user: User, version: int) -> User:
    """D-40: undoes a deactivation. Tokens revoked at deactivation stay revoked."""
    if user.is_active:
        raise BusinessRuleError("already_active", ALREADY_ACTIVE)
    return update_with_version(
        user, version, actor, audit_action=AuditAction.USER_REACTIVATE, is_active=True
    )


def unlock_user(actor: User, user: User, version: int) -> User:
    """Ends a lockout (RG-01) before its 15 minutes are over and resets the failure count."""
    return update_with_version(
        user,
        version,
        actor,
        audit_action=AuditAction.USER_UNLOCK,
        failed_login_attempts=0,
        locked_until=None,
    )


def theme_of(user: User) -> str:
    """The user's theme (EF-72); light until they choose."""
    preference = UserPreference.objects.filter(user=user).only("theme").first()
    return preference.theme if preference else Theme.LIGHT


def set_theme(user: User, theme: str) -> str:
    """Remember the user's theme (EF-72). A display preference: not versioned, not audited."""
    UserPreference.objects.update_or_create(user=user, defaults={"theme": theme})
    return theme

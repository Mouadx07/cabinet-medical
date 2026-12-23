"""Purge of the fictitious test accounts: `manage.py seed --reset` (`make seed`) and
`manage.py purge_test_accounts` (teardown of the end-to-end run).

A test account is one of the throwaway accounts the end-to-end tests create
(`…@e2e.medicab.test`) or an old manual check of T-12 (`t12.…` on a `.test` domain, RFC 2606:
never a real mailbox). No other account is ever matched.

An account nothing refers to (it never signed in and owns no record) is deleted, with its
password history and its refresh tokens: it is an empty fictitious row. Any other account is
**deactivated**, never deleted (RG-27): the audit log points at it and its rows can be neither
deleted nor updated (RG-28, `AuditEvent.actor` is `PROTECT`), and its appointments,
consultations and invoices stay as they are (RG-16, RG-21). The deactivation works like EF-09:
version-checked (RG-26), audited, refresh tokens revoked (RG-02). The audit table is never
touched except for that one appended event.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field

from django.db import transaction
from django.db.models import ForeignObjectRel, Q
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken

from accounts.models import PasswordHistory, User, normalize_email_address
from accounts.services import PROTECTED_ROLES, revoke_tokens
from audit.models import AuditAction
from common.locking import update_with_version

E2E_DOMAIN = "e2e.medicab.test"
T12_PREFIX = "t12."
RESERVED_TLD = ".test"
#: Rows that belong to the account itself and go with it when it is deleted.
ACCOUNT_OWNED: tuple[type, ...] = (PasswordHistory, OutstandingToken)


@dataclass
class PurgeReport:
    deleted: list[str] = field(default_factory=list)
    deactivated: list[str] = field(default_factory=list)
    #: The last active administrator or Responsable (D-14, D-69): the clinic keeps one of each.
    kept: list[str] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        return bool(self.deleted or self.deactivated)


def is_test_account(email: str) -> bool:
    email = normalize_email_address(email)
    return email.endswith(f"@{E2E_DOMAIN}") or (
        email.startswith(T12_PREFIX) and email.endswith(RESERVED_TLD)
    )


def matching_test_accounts() -> Q:
    return Q(email__endswith=f"@{E2E_DOMAIN}") | (
        Q(email__startswith=T12_PREFIX) & Q(email__endswith=RESERVED_TLD)
    )


def is_referenced(user: User) -> bool:
    """True when any row outside the account itself points at `user`: an audit event, an
    appointment, a record it created or updated, an account it created… Hidden relations
    (`related_name="+"`, such as the audit actor and `created_by`) included."""
    for relation in User._meta.get_fields(include_hidden=True):
        if not isinstance(relation, ForeignObjectRel):
            continue
        model = relation.related_model
        if model in ACCOUNT_OWNED:
            continue
        if model._base_manager.filter(**{relation.field.name: user}).exists():
            return True
    return False


def _last_active_holder(user: User) -> bool:
    """Is `user` the last active account, test accounts aside, with a protected role?"""
    others = User.objects.filter(is_active=True).exclude(pk=user.pk)
    others = others.exclude(matching_test_accounts())
    return any(
        user.has_role(role) and not others.filter(roles__contains=[role]).exists()
        for role in PROTECTED_ROLES
    )


def purge_test_accounts(emails: Iterable[str] | None = None) -> PurgeReport:
    """Delete or deactivate the test accounts (all of them, or only those of `emails`), in one
    transaction. Running it twice changes nothing the second time."""
    report = PurgeReport()
    accounts = User.objects.filter(matching_test_accounts())
    if emails is not None:
        accounts = accounts.filter(email__in=[normalize_email_address(e) for e in emails])
    with transaction.atomic():
        for user in accounts.order_by("email"):
            if not is_referenced(user):
                OutstandingToken.objects.filter(user=user).delete()
                user.delete()  # password history: CASCADE
                report.deleted.append(user.email)
            elif not user.is_active:
                continue
            elif _last_active_holder(user):
                report.kept.append(user.email)
            else:
                update_with_version(
                    user,
                    user.version,
                    None,
                    audit_action=AuditAction.USER_DEACTIVATE,
                    is_active=False,
                )
                revoke_tokens(user)
                report.deactivated.append(user.email)
    return report

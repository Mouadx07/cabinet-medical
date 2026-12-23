"""User accounts (D-32, T-08): e-mail login, roles, lockout state and password history.

INPE, signature and stamp are not here: they live on `DoctorProfile` (D-09, T-24).
"""

from collections.abc import Iterable
from typing import Any, ClassVar

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.postgres.fields import ArrayField
from django.db import models, transaction
from django.db.models.functions import Lower
from django.utils import timezone

from common.models import BaseModel
from common.validators import validate_moroccan_phone

# RG-03 / D-34: number of password hashes kept per user (current one included).
PASSWORD_HISTORY_SIZE = 3


def normalize_email_address(email: str) -> str:
    """Logins are case-insensitive: store e-mails trimmed and lowercased."""
    return email.strip().lower()


class Role(models.TextChoices):
    MEDECIN = "MEDECIN", "Médecin"
    SECRETAIRE = "SECRETAIRE", "Secrétaire"
    RESPONSABLE = "RESPONSABLE", "Responsable du cabinet"
    ADMIN = "ADMIN", "Administrateur technique"


# D-69: the role sets an account may hold, each in the order of `Role`. The technical
# administrator is always alone (no access to patient data, cahier §3.1).
ALLOWED_ROLE_SETS: tuple[tuple[Role, ...], ...] = (
    (Role.MEDECIN,),
    (Role.SECRETAIRE,),
    (Role.RESPONSABLE,),
    (Role.ADMIN,),
    (Role.MEDECIN, Role.RESPONSABLE),
    (Role.SECRETAIRE, Role.RESPONSABLE),
)


def ordered_roles(roles: Iterable[str]) -> list[str]:
    """`roles` in the order of `Role` (the stored order); duplicates and unknown values are
    kept, so that the database constraint refuses them."""
    rank = {role: index for index, role in enumerate(Role.values)}
    return sorted((str(role) for role in roles), key=lambda role: rank.get(role, len(rank)))


class UserManager(BaseUserManager["User"]):
    use_in_migrations = True

    def create_user(self, email: str, password: str | None = None, **extra: Any) -> "User":
        if not email:
            raise ValueError("L’adresse e-mail est obligatoire.")
        user = self.model(email=normalize_email_address(email), **extra)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_superuser(self, email: str, password: str | None = None, **extra: Any) -> "User":
        """Bootstrap account (`createsuperuser`): an active technical administrator."""
        extra.setdefault("roles", [Role.ADMIN])
        extra.setdefault("is_active", True)
        return self.create_user(email, password, **extra)

    def get_by_natural_key(self, username: str | None) -> "User":
        return self.get(email=normalize_email_address(username or ""))


class User(BaseModel, AbstractBaseUser):
    email = models.EmailField("adresse e-mail", unique=True)
    first_name = models.CharField("prénom", max_length=150, blank=True)
    last_name = models.CharField("nom", max_length=150, blank=True)
    phone = models.CharField(
        "téléphone", max_length=13, blank=True, validators=[validate_moroccan_phone]
    )
    roles = ArrayField(models.CharField(max_length=11, choices=Role.choices), verbose_name="rôles")
    is_active = models.BooleanField("actif", default=True)
    must_change_password = models.BooleanField("mot de passe à changer", default=False)
    failed_login_attempts = models.PositiveSmallIntegerField("échecs de connexion", default=0)
    locked_until = models.DateTimeField("verrouillé jusqu’à", null=True, blank=True)
    # RG-01 / D-44: start of the current streak of failed logins.
    failed_login_first_at = models.DateTimeField("premier échec de la série", null=True, blank=True)

    objects: ClassVar[UserManager] = UserManager()

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS: ClassVar[list[str]] = ["first_name", "last_name"]

    class Meta:
        verbose_name = "utilisateur"
        verbose_name_plural = "utilisateurs"
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.UniqueConstraint(Lower("email"), name="accounts_user_email_ci_unique"),
            # At least one role, no duplicate, allowed sets only (D-69): the stored arrays are
            # exactly these ones.
            models.CheckConstraint(
                condition=models.Q(roles__in=[list(roles) for roles in ALLOWED_ROLE_SETS]),
                name="accounts_user_roles_valid",
            ),
        ]

    def __str__(self) -> str:
        return self.get_full_name() or self.email

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.email = normalize_email_address(self.email)
        self.roles = ordered_roles(self.roles or [])
        # AbstractBaseUser keeps the raw password in `_password` until the next save. Record the
        # new hash only when this save really writes the password column (RG-03, D-34).
        update_fields = kwargs.get("update_fields")
        password_written = update_fields is None or "password" in update_fields
        password_changed = self._password is not None and password_written  # type: ignore[attr-defined]
        with transaction.atomic():
            super().save(*args, **kwargs)
            if password_changed and self.has_usable_password():
                PasswordHistory.record(self)

    def has_role(self, role: str) -> bool:
        """For data (« is this account a doctor? »). A right is never decided here: that is
        `common.permissions_matrix`."""
        return role in self.roles

    @property
    def main_role(self) -> str:
        """The first role in the order Médecin, Secrétaire, Responsable, Admin (D-69): the
        launcher's « Aujourd’hui » cards and the default dashboard."""
        return ordered_roles(self.roles)[0]

    @property
    def is_locked(self) -> bool:
        return self.locked_until is not None and self.locked_until > timezone.now()

    def get_full_name(self) -> str:
        return f"{self.first_name} {self.last_name}".strip()

    def get_short_name(self) -> str:
        return self.first_name or self.email


class PasswordHistory(models.Model):
    """The last password hashes of a user, to refuse reusing them (RG-03, D-34).

    Security metadata, not a business record: append-only, never edited, so it does not
    carry the BaseModel version. The auto-increment key gives a strict order of insertion.
    """

    id = models.BigAutoField(primary_key=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="password_history")
    password_hash = models.CharField("empreinte", max_length=128)
    created_at = models.DateTimeField("date", auto_now_add=True)

    class Meta:
        verbose_name = "historique des mots de passe"
        verbose_name_plural = "historiques des mots de passe"
        indexes: ClassVar[list[models.Index]] = [
            models.Index(fields=["user", "-id"], name="accounts_pwh_user_recent"),
        ]

    def __str__(self) -> str:
        return f"{self.user_id} @ {self.created_at:%Y-%m-%d %H:%M}"

    @classmethod
    def recent_hashes(cls, user: User) -> list[str]:
        rows = cls.objects.filter(user=user).order_by("-id")
        return list(rows.values_list("password_hash", flat=True)[:PASSWORD_HISTORY_SIZE])

    @classmethod
    def record(cls, user: User) -> None:
        cls.objects.create(user=user, password_hash=user.password)
        keep = cls.objects.filter(user=user).order_by("-id")[:PASSWORD_HISTORY_SIZE]
        kept = list(keep.values_list("pk", flat=True))
        cls.objects.filter(user=user).exclude(pk__in=kept).delete()


class Theme(models.TextChoices):
    LIGHT = "light", "Clair"
    DARK = "dark", "Sombre"


class UserPreference(models.Model):
    """Display preferences of a user, remembered on the server so they follow the user from
    one computer to another (EF-72: the theme). Not a business record: no version, no audit;
    only the user changes it. A user without a row has the defaults."""

    user = models.OneToOneField(
        User, on_delete=models.CASCADE, primary_key=True, related_name="preference"
    )
    theme = models.CharField("thème", max_length=5, choices=Theme.choices, default=Theme.LIGHT)
    updated_at = models.DateTimeField("modifié le", auto_now=True)

    class Meta:
        verbose_name = "préférence d’affichage"
        verbose_name_plural = "préférences d’affichage"
        constraints: ClassVar[list[models.BaseConstraint]] = [
            models.CheckConstraint(
                condition=models.Q(theme__in=Theme.values), name="accounts_pref_theme_valid"
            ),
        ]

    def __str__(self) -> str:
        return f"{self.user_id}: {self.theme}"

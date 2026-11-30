"""Password policy pieces that Django does not ship (RG-03, D-34)."""

from typing import Any

from django.contrib.auth.hashers import check_password
from django.core.exceptions import ValidationError

from accounts.models import PASSWORD_HISTORY_SIZE, PasswordHistory


class PasswordHistoryValidator:
    """Refuse a password equal to one of the user's last 3 passwords (current one included)."""

    message = "Ce mot de passe a déjà été utilisé. Choisissez-en un différent des 3 précédents."

    def validate(self, password: str, user: Any = None) -> None:
        if user is None or user.pk is None or user._state.adding:
            return
        for encoded in PasswordHistory.recent_hashes(user):
            if check_password(password, encoded):
                raise ValidationError(self.message, code="password_reused")

    def get_help_text(self) -> str:
        return f"Votre mot de passe doit être différent des {PASSWORD_HISTORY_SIZE} précédents."

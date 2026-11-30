"""Login events from Django's auth signals (EF-57, D-21).

`authenticate()` sends `user_login_failed` when no backend accepts the credentials (wrong
password, unknown e-mail, inactive account); the login endpoint (T-09) sends `user_logged_in`
after issuing the tokens. Both are logged here, so no login path can skip the audit.
"""

from typing import Any

from django.contrib.auth import get_user_model
from django.contrib.auth.signals import user_logged_in, user_login_failed
from django.dispatch import receiver

from audit import services


@receiver(user_login_failed, dispatch_uid="audit_login_failed")
def on_login_failed(sender: Any, credentials: dict[str, Any], **kwargs: Any) -> None:
    username_field = get_user_model().USERNAME_FIELD
    email = credentials.get(username_field) or credentials.get("username") or ""
    services.log_login_failure(str(email))


@receiver(user_logged_in, dispatch_uid="audit_logged_in")
def on_logged_in(sender: Any, user: Any, **kwargs: Any) -> None:
    services.log_login_success(user)

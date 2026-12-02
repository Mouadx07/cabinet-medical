"""Signed download links of attachments (EF-24): valid 5 minutes, for one document and one user.

The token is signed with the project's secret key (`django.core.signing`), so it cannot be
forged or edited. The download also requires the session of the user it was issued to, who
must still be allowed to read clinical records (RG-30): a link copied into another browser,
by another user or after the access was withdrawn is useless.
"""

from datetime import datetime, timedelta
from typing import Any

from django.core import signing
from django.utils import timezone
from rest_framework import status

from common.errors import BusinessRuleError

SALT = "medicab.documents.download"
LINK_LIFETIME = timedelta(minutes=5)

LINK_EXPIRED = "Ce lien de téléchargement a expiré. Demandez un nouveau lien."
LINK_INVALID = "Ce lien de téléchargement n’est pas valide."


class LinkRefusedError(BusinessRuleError):
    status_code = status.HTTP_403_FORBIDDEN
    default_code = "link_invalid"


def make_token(document_id: Any, user_id: Any) -> tuple[str, datetime]:
    """A token for this document and this user, and the moment it stops working."""
    token = signing.dumps({"d": str(document_id), "u": str(user_id)}, salt=SALT, compress=False)
    return token, timezone.now() + LINK_LIFETIME


def check_token(token: str, document_id: Any, user_id: Any) -> None:
    """Raises `LinkRefusedError` unless the token is genuine, fresh and for this user/document."""
    try:
        payload = signing.loads(token, salt=SALT, max_age=LINK_LIFETIME)
    except signing.SignatureExpired as exc:
        raise LinkRefusedError("link_expired", LINK_EXPIRED) from exc
    except signing.BadSignature as exc:
        raise LinkRefusedError("link_invalid", LINK_INVALID) from exc
    if not isinstance(payload, dict) or payload != {"d": str(document_id), "u": str(user_id)}:
        raise LinkRefusedError("link_invalid", LINK_INVALID)

"""Security e-mails sent after the response (EF-02, D-16, EF-06, ADR-0004).

The lock notice and the reset link only exist for real accounts. Sending them inside the
request would make an existing account answer later than an unknown one (up to the SMTP
timeout when the mail server is down), which tells an attacker the account exists. They are
handed to a small thread pool instead; the message is fully built before, in the request.

Celery (Lot 2) can replace this pool without changing the callers. In tests the pool is
switched off with `MAIL_SEND_IN_BACKGROUND = False` so `mail.outbox` is filled at once.
"""

import logging
from concurrent.futures import Future, ThreadPoolExecutor

from django.conf import settings
from django.core.mail import send_mail

logger = logging.getLogger("medicab.mail")

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="medicab-mail")


def _deliver(subject: str, body: str, recipient: str) -> None:
    """A mail failure is logged, never shown to the caller (it would leak the account)."""
    try:
        send_mail(subject, body, settings.DEFAULT_FROM_EMAIL, [recipient], fail_silently=False)
    except Exception:
        logger.exception("Could not send the e-mail %r", subject)


def send_security_mail(subject: str, body: str, recipient: str) -> Future[None] | None:
    """Send now in tests, after the response otherwise. Returns the pending send, if any."""
    if not getattr(settings, "MAIL_SEND_IN_BACKGROUND", True):
        _deliver(subject, body, recipient)
        return None
    return _pool.submit(_deliver, subject, body, recipient)

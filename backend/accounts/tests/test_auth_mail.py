"""Security e-mails leave after the response (EF-02, EF-06, D-16, ADR-0004).

An existing account must not answer later than an unknown one because a mail is being sent:
the SMTP call is blocked here until the response has come back.
"""

import threading
from collections.abc import Iterator
from concurrent.futures import Future
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts import auth_services, mailer
from accounts.tests.auth_helpers import login
from accounts.tests.factories import UserFactory

pytestmark = pytest.mark.django_db

WRONG = "Mauvais-Mot-De-Passe-2026"


class BlockedSmtp:
    """Stands for a slow or dead mail server: every send waits until `release()`."""

    def __init__(self) -> None:
        self.gate = threading.Event()
        self.sent: list[tuple[str, list[str]]] = []
        self.futures: list[Future[None]] = []

    def send_mail(self, subject: str, body: str, sender: str, to: list[str], **_: Any) -> int:
        assert self.gate.wait(timeout=10), "the test never released the mail server"
        self.sent.append((subject, to))
        return 1

    def release(self) -> list[tuple[str, list[str]]]:
        self.gate.set()
        for future in self.futures:
            future.result(timeout=10)
        return self.sent


@pytest.fixture
def smtp(monkeypatch: pytest.MonkeyPatch, settings: Any) -> Iterator[BlockedSmtp]:
    settings.MAIL_SEND_IN_BACKGROUND = True
    blocked = BlockedSmtp()
    monkeypatch.setattr(mailer, "send_mail", blocked.send_mail)
    real = mailer.send_security_mail

    def tracked(subject: str, body: str, recipient: str) -> Future[None] | None:
        future = real(subject, body, recipient)
        if future is not None:
            blocked.futures.append(future)
        return future

    monkeypatch.setattr(auth_services, "send_security_mail", tracked)
    yield blocked
    blocked.gate.set()  # never leave a worker waiting


def test_d16_lock_email_does_not_delay_the_response(smtp: BlockedSmtp):
    owner = UserFactory.create(email="dr.tazi@medicab.test")
    client = APIClient()

    responses = [login(client, owner.email, WRONG) for _ in range(5)]  # 5th locks

    assert [response.status_code for response in responses] == [401] * 5
    assert smtp.sent == []  # answered while the mail server was still blocked
    sent = smtp.release()
    assert len(sent) == 1
    assert sent[0][1] == ["dr.tazi@medicab.test"]


def test_ef06_reset_request_does_not_wait_for_the_mail(smtp: BlockedSmtp):
    UserFactory.create(email="salma@medicab.test")

    known = APIClient().post(
        "/api/auth/password-reset", {"email": "salma@medicab.test"}, format="json"
    )
    unknown = APIClient().post(
        "/api/auth/password-reset", {"email": "inconnu@medicab.test"}, format="json"
    )

    assert known.status_code == unknown.status_code == 202
    assert smtp.sent == []
    assert [to for _, to in smtp.release()] == [["salma@medicab.test"]]


def test_d16_mail_server_failure_is_logged_not_raised(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
):
    def broken(*_: Any, **__: Any) -> int:
        raise ConnectionRefusedError("mailpit down")

    monkeypatch.setattr(mailer, "send_mail", broken)

    mailer._deliver("Sujet", "Corps", "dr.tazi@medicab.test")

    assert "Could not send the e-mail" in caplog.text

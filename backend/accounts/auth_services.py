"""Authentication (EF-01 → EF-07, RG-01, D-16, D-17, D-19, D-21, D-44, D-45, ADR-0004).

Views stay thin: every rule lives here.

- Login answers the same `invalid_credentials` error for an unknown e-mail, a wrong password,
  a locked or an inactive account (EF-02). Failures and successes are audited through
  Django's auth signals (`audit.signals`, D-21); the lock itself is audited here (EF-03).
- Refresh tokens carry `sid` and `session_start`; they expire after 30 min without refresh
  and never after `session_start + 12 h` (D-17). Each refresh rotates the token; the old one
  is blacklisted but still accepted for 10 s (cache key `auth:rotated:<jti>`).
- Login bookkeeping is written without bumping `version`; password changes bump it under a
  row lock through `set_password` (D-45).
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime

from django.conf import settings
from django.contrib.auth import authenticate, user_logged_in
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import PasswordResetTokenGenerator
from django.core.cache import cache
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from rest_framework import exceptions, status
from rest_framework.exceptions import ValidationError
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.settings import api_settings as jwt_settings
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken, Token
from rest_framework_simplejwt.utils import datetime_from_epoch

from accounts.mailer import send_security_mail
from accounts.models import User, normalize_email_address
from audit.models import AuditAction, AuditResult
from audit.services import log, log_login_failure

INVALID_CREDENTIALS = "E-mail ou mot de passe incorrect."
SESSION_EXPIRED = "Votre session a expiré. Reconnectez-vous."
WRONG_CURRENT_MESSAGE = "Le mot de passe actuel est incorrect."
RESET_LINK_INVALID = "Ce lien de réinitialisation n’est plus valide. Demandez-en un nouveau."

# Hash compared when the e-mail is unknown, so that the answer takes the same time (EF-02).
_DUMMY_HASH = make_password("medicab-dummy-password-for-timing")


class InvalidCredentials(exceptions.AuthenticationFailed):
    default_detail = INVALID_CREDENTIALS
    default_code = "invalid_credentials"


class SessionExpired(exceptions.AuthenticationFailed):
    default_detail = SESSION_EXPIRED
    default_code = "session_expired"


class InvalidResetToken(exceptions.APIException):
    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = RESET_LINK_INVALID
    default_code = "invalid_reset_token"


@dataclass(frozen=True)
class Session:
    """What the login and refresh endpoints return: the access token in the body and the
    refresh token for the httpOnly cookie (never in a body)."""

    user: User
    access: str
    access_expires_at: datetime
    refresh: str
    refresh_expires_at: datetime
    session_expires_at: datetime


# --- Login (EF-01, EF-02, EF-03, RG-01) ---------------------------------------------------------


def _record_failure(user: User) -> None:
    """RG-01 / D-44: count the failure in the current streak; the 5th one locks 15 min."""
    now = timezone.now()
    with transaction.atomic():
        row = User.objects.select_for_update().get(pk=user.pk)
        streak_start = row.failed_login_first_at
        if streak_start is None or now - streak_start > settings.LOGIN_FAILURE_WINDOW:
            attempts, streak_start = 1, now
        else:
            attempts = row.failed_login_attempts + 1
        if attempts < settings.LOGIN_MAX_FAILURES:
            # D-45: security bookkeeping, no version bump.
            User.objects.filter(pk=row.pk).update(
                failed_login_attempts=attempts, failed_login_first_at=streak_start
            )
            return
        locked_until = now + settings.LOGIN_LOCK_DURATION
        User.objects.filter(pk=row.pk).update(
            failed_login_attempts=0, failed_login_first_at=None, locked_until=locked_until
        )
        log(
            None,
            AuditAction.ACCOUNT_LOCKED,
            row,
            AuditResult.SUCCESS,
            {"failed_attempts": attempts, "locked_until": locked_until.isoformat()},
        )
    send_security_mail(
        "MediCAB — votre compte est verrouillé pendant 15 minutes",
        (
            "Bonjour,\n\n"
            f"Après {attempts} tentatives de connexion échouées, votre compte MediCAB est "
            "verrouillé pendant 15 minutes.\n"
            "Si ces tentatives ne viennent pas de vous, prévenez l’administrateur du cabinet.\n"
        ),
        row.email,
    )


def _reset_failures(user: User) -> None:
    User.objects.filter(pk=user.pk).update(
        failed_login_attempts=0, failed_login_first_at=None, locked_until=None
    )


def login(request: HttpRequest | None, email: str, password: str) -> Session:
    """EF-01. Any refusal raises the same `InvalidCredentials` (EF-02, D-16)."""
    email = normalize_email_address(email)
    known = User.objects.filter(email=email).first()
    if known is not None and known.is_active and known.is_locked:
        check_password(password, _DUMMY_HASH)  # same cost as a real check
        log_login_failure(email, reason="locked")  # the lock is not extended (RG-01)
        raise InvalidCredentials()

    # ModelBackend refuses inactive users and unknown e-mails (with a hash, for timing) and
    # sends `user_login_failed`, which the audit app records (D-21).
    user = authenticate(request, email=email, password=password)
    if user is None:
        if known is not None and known.is_active:
            _record_failure(known)
        raise InvalidCredentials()

    _reset_failures(user)
    session = _open_session(user)
    # Audited by `audit.signals`; Django's receiver also stores last_login (D-45).
    user_logged_in.send(sender=User, request=request, user=user)
    return session


# --- Tokens (EF-04, D-17) -----------------------------------------------------------------


class _SessionRefreshToken(RefreshToken):
    """Signature, expiry and type are verified on decode; the blacklist is checked by
    `refresh()` itself, because a just-rotated token is still accepted for 10 s."""

    def verify(self) -> None:
        Token.verify(self)


def _rotated_key(jti: str) -> str:
    return f"auth:rotated:{jti}"


def _logged_out_key(sid: str) -> str:
    return f"auth:logged-out:{sid}"


def _issue(user: User, sid: str, session_start: datetime) -> Session:
    now = timezone.now()
    session_end = session_start + settings.AUTH_SESSION_MAX_AGE
    refresh_end = min(now + jwt_settings.REFRESH_TOKEN_LIFETIME, session_end)

    refresh = RefreshToken()
    refresh[jwt_settings.USER_ID_CLAIM] = str(user.pk)
    refresh["sid"] = sid
    refresh["session_start"] = int(session_start.timestamp())
    refresh.set_exp(from_time=now, lifetime=refresh_end - now)
    # Recorded so that deactivation (RG-02) and logout can blacklist it.
    OutstandingToken.objects.create(
        user=user,
        jti=refresh[jwt_settings.JTI_CLAIM],
        token=str(refresh),
        created_at=now,
        expires_at=datetime_from_epoch(refresh["exp"]),
    )

    access = AccessToken.for_user(user)
    return Session(
        user=user,
        access=str(access),
        access_expires_at=datetime_from_epoch(access["exp"]),
        refresh=str(refresh),
        refresh_expires_at=datetime_from_epoch(refresh["exp"]),
        session_expires_at=session_end,
    )


def _open_session(user: User) -> Session:
    now = timezone.now().replace(microsecond=0)
    return _issue(user, uuid.uuid4().hex, now)


def _decode(raw: str | None) -> _SessionRefreshToken:
    if not raw:
        raise SessionExpired()
    try:
        return _SessionRefreshToken(raw)  # type: ignore[arg-type]  # stubs omit the str form
    except TokenError as exc:
        raise SessionExpired() from exc


def refresh(raw: str | None) -> Session:
    """EF-04 / D-17: rotate the refresh token; the session never outlives 12 h."""
    token = _decode(raw)
    jti, sid = str(token[jwt_settings.JTI_CLAIM]), str(token.get("sid", ""))
    session_start_epoch = token.get("session_start")
    if not sid or session_start_epoch is None:
        raise SessionExpired()
    session_start = datetime_from_epoch(session_start_epoch)
    if timezone.now() >= session_start + settings.AUTH_SESSION_MAX_AGE:
        raise SessionExpired()

    with transaction.atomic():
        # The user first, like a change of roles or a deactivation: whichever comes second
        # waits, then sees the other's tokens. Otherwise the new token could outlive the
        # revocation, or the two could deadlock (D-69).
        user = (
            User.objects.select_for_update()
            .filter(pk=token.get(jwt_settings.USER_ID_CLAIM))
            .first()
        )
        if user is None or not user.is_active:  # RG-02
            raise SessionExpired()
        outstanding = OutstandingToken.objects.select_for_update().filter(jti=jti).first()
        if outstanding is None:
            raise SessionExpired()
        if BlacklistedToken.objects.filter(token=outstanding).exists():
            # D-17 grace: a token rotated less than 10 s ago (and not logged out since) is
            # replayed into a new token of the same session, so the 12 h cap is unchanged.
            in_grace = cache.get(_rotated_key(jti)) and not cache.get(_logged_out_key(sid))
            if not in_grace:
                raise SessionExpired()
        else:
            BlacklistedToken.objects.create(token=outstanding)
            cache.set(_rotated_key(jti), 1, settings.AUTH_ROTATION_GRACE.total_seconds())

        return _issue(user, sid, session_start)


def _cancel_grace(sid: str) -> None:
    grace = settings.AUTH_ROTATION_GRACE.total_seconds()
    cache.set(_logged_out_key(sid), 1, grace + 5)


def cancel_rotation_grace(tokens: Iterable[str]) -> None:
    """The sessions of these refresh tokens are over: a token they rotated less than 10 s ago
    is no longer accepted either (D-17, D-69)."""
    for raw in tokens:
        try:
            sid = str(_SessionRefreshToken(raw).get("sid", ""))  # type: ignore[arg-type]
        except TokenError:  # expired: nothing left to replay
            continue
        if sid:
            _cancel_grace(sid)


def logout(raw: str | None) -> None:
    """EF-05: revoke the refresh token (and cancel its session's 10 s grace). Idempotent."""
    if not raw:
        return
    try:
        token = _decode(raw)
    except SessionExpired:
        return
    sid = str(token.get("sid", ""))
    if sid:
        _cancel_grace(sid)
    outstanding = OutstandingToken.objects.filter(jti=token[jwt_settings.JTI_CLAIM]).first()
    if outstanding is not None:
        BlacklistedToken.objects.get_or_create(token=outstanding)


# --- Passwords (RG-03, D-19, D-34, D-45, EF-06) ----------------------------------------------


def _validate_new_password(user: User, password: str, field: str) -> None:
    try:
        validate_password(password, user=user)
    except DjangoValidationError as exc:
        raise ValidationError({field: list(exc.messages)}) from exc


def _store_password(user: User, raw_password: str) -> User:
    """D-45: `set_password` records the D-34 history; the version is bumped under a lock."""
    with transaction.atomic():
        row = User.objects.select_for_update().get(pk=user.pk)
        row.set_password(raw_password)
        row.must_change_password = False
        row.version += 1
        row.updated_by = user
        row.save()
    return row


def change_password(user: User, current_password: str, new_password: str) -> User:
    """D-19: the only way out of a forced password change."""
    if not user.check_password(current_password):
        raise ValidationError({"current_password": [WRONG_CURRENT_MESSAGE]})
    _validate_new_password(user, new_password, "new_password")
    return _store_password(user, new_password)


class _ResetTokens(PasswordResetTokenGenerator):
    key_salt = "medicab.accounts.password-reset"


reset_tokens = _ResetTokens()


def reset_link(user: User) -> str:
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = reset_tokens.make_token(user)
    return f"{settings.APP_ORIGIN}/reinitialiser-mot-de-passe?uid={uid}&token={token}"


def request_password_reset(email: str) -> None:
    """EF-06: always the same answer; a link only for an existing active account."""
    user = User.objects.filter(email=normalize_email_address(email), is_active=True).first()
    if user is None:
        return
    send_security_mail(
        "MediCAB — réinitialisation de votre mot de passe",
        (
            "Bonjour,\n\n"
            "Pour choisir un nouveau mot de passe, ouvrez ce lien (valable 30 minutes, "
            "utilisable une seule fois) :\n"
            f"{reset_link(user)}\n\n"
            "Si vous n’avez rien demandé, ignorez ce message.\n"
        ),
        user.email,
    )


def _user_from_uid(uid: str) -> User | None:
    try:
        pk = uuid.UUID(force_str(urlsafe_base64_decode(uid)))
    except (TypeError, ValueError):
        return None
    return User.objects.filter(pk=pk, is_active=True).first()


def confirm_password_reset(uid: str, token: str, new_password: str) -> User:
    """EF-06: 30 min, single use (the token covers the password hash, which changes here)."""
    user = _user_from_uid(uid)
    if user is None or not reset_tokens.check_token(user, token):
        raise InvalidResetToken()
    _validate_new_password(user, new_password, "new_password")
    return _store_password(user, new_password)


def cookie_max_age(session: Session) -> int:
    return max(0, int((session.refresh_expires_at - timezone.now()).total_seconds()))

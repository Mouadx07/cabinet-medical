"""T-11: audit events, append-only tables, logins, field changes (EF-57, RG-28, D-12/13/21/33)."""

import hashlib
import json

import pytest
from django.contrib.auth import authenticate
from django.contrib.auth.signals import user_logged_in
from django.db import IntegrityError, connection, transaction

from accounts.models import Role, User
from accounts.tests.factories import TEST_PASSWORD, UserFactory
from audit.models import AuditAction, AuditEvent, AuditResult, InternalNote
from audit.services import ClinicalContentError, diff_changes, log
from common.locking import StaleVersionError, update_with_version
from tests_support.factories import MemoFactory, PersonFactory

pytestmark = pytest.mark.django_db


# --- RG-28 / EF-58 / D-12 / D-33: append-only, enforced by the database --------------------


def _event() -> AuditEvent:
    return log(UserFactory.create(), AuditAction.PATIENT_CREATE, None, AuditResult.SUCCESS)


def _note() -> InternalNote:
    return InternalNote.objects.create(
        author=UserFactory.create(), resource_type="tests_support.person", resource_id="x", text="A"
    )


def test_rg28_update_on_audit_table_raises():
    event = _event()

    with pytest.raises(IntegrityError, match="append_only"), transaction.atomic():
        AuditEvent.objects.filter(pk=event.pk).update(result=AuditResult.FAILURE)

    event.refresh_from_db()
    assert event.result == AuditResult.SUCCESS


def test_rg28_delete_on_audit_table_raises():
    event = _event()

    with pytest.raises(IntegrityError, match="append_only"), transaction.atomic():
        AuditEvent.objects.filter(pk=event.pk).delete()

    assert AuditEvent.objects.filter(pk=event.pk).exists()


def test_rg28_raw_sql_update_is_refused_too():
    event = _event()

    with pytest.raises(IntegrityError), transaction.atomic(), connection.cursor() as cursor:
        cursor.execute("UPDATE audit_auditevent SET details = '{}' WHERE id = %s", [event.pk])


def test_rg28_model_save_of_existing_event_is_refused():
    event = _event()
    event.result = AuditResult.FAILURE

    with pytest.raises(ValueError, match="RG-28"):
        event.save()


def test_d33_truncate_is_not_blocked():
    _event()

    with connection.cursor() as cursor:
        # TRUNCATE refuses to run while the transaction has pending trigger events: Django's
        # deferred foreign-key checks, unrelated to the append-only trigger. Fire them now.
        # Not a transaction=True test on purpose: its final flush would empty the whole
        # database (data-migration rows included) and break `pytest --reuse-db` runs.
        cursor.execute("SET CONSTRAINTS ALL IMMEDIATE")
        cursor.execute("TRUNCATE audit_auditevent")

    assert AuditEvent.objects.count() == 0


def test_d12_internal_note_update_raises():
    note = _note()

    with pytest.raises(IntegrityError, match="append_only"), transaction.atomic():
        InternalNote.objects.filter(pk=note.pk).update(text="Modifié")


def test_d12_internal_note_delete_raises():
    note = _note()

    with pytest.raises(IntegrityError, match="append_only"), transaction.atomic():
        InternalNote.objects.filter(pk=note.pk).delete()

    assert InternalNote.objects.filter(pk=note.pk).exists()


# --- audit.log() --------------------------------------------------------------------------


def test_ef57_log_records_actor_role_resource_and_result():
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    person = PersonFactory.create()

    event = log(secretary, AuditAction.PATIENT_ARCHIVE, person, AuditResult.SUCCESS, {"n": 1})

    event.refresh_from_db()
    assert event.actor == secretary
    assert event.actor_role == Role.SECRETAIRE
    assert event.resource_type == "tests_support.person"
    assert event.resource_id == str(person.pk)
    assert event.details == {"n": 1}
    assert event.created_at is not None


def test_d13_log_rejects_clinical_detail_keys():
    with pytest.raises(ClinicalContentError):
        log(UserFactory.create(), AuditAction.RECORD_UPDATE, None, details={"diagnosis": "Angine"})

    assert AuditEvent.objects.count() == 0


# --- Logins (EF-57, D-21) -----------------------------------------------------------------


def test_ef57_login_success_is_logged():
    user = UserFactory.create()

    user_logged_in.send(sender=User, request=None, user=user)

    event = AuditEvent.objects.get(action=AuditAction.LOGIN_SUCCESS)
    assert event.actor == user
    assert event.result == AuditResult.SUCCESS


def test_ef57_login_failure_known_email_logged_with_actor():
    user = UserFactory.create(email="amina@medicab.test")
    wrong = "mauvais-mot-de-passe"

    assert authenticate(None, email="Amina@Medicab.test", password=wrong) is None

    event = AuditEvent.objects.get(action=AuditAction.LOGIN_FAILURE)
    assert event.actor == user
    assert event.result == AuditResult.FAILURE
    assert event.details == {"reason": "invalid_credentials"}
    assert "mauvais" not in json.dumps(event.details)


def test_ef57_valid_credentials_log_no_failure():
    user = UserFactory.create()

    assert authenticate(None, email=user.email, password=TEST_PASSWORD) == user

    assert not AuditEvent.objects.filter(action=AuditAction.LOGIN_FAILURE).exists()


def test_d21_unknown_email_failure_stores_hash_not_email():
    typed = "  Inconnu@Example.COM "

    authenticate(None, email=typed, password="peu-importe-1234")  # noqa: S106

    event = AuditEvent.objects.get(action=AuditAction.LOGIN_FAILURE)
    expected = hashlib.sha256(b"inconnu@example.com").hexdigest()
    assert event.actor is None
    assert event.details == {"reason": "unknown_email", "email_sha256": expected}
    stored = json.dumps(
        [event.details, event.resource_type, event.resource_id, event.request_id]
    ).lower()
    assert "inconnu" not in stored
    assert "example" not in stored


# --- Field changes (D-13) -----------------------------------------------------------------


def test_d13_admin_field_change_logs_old_and_new():
    actor = UserFactory.create(role=Role.SECRETAIRE)
    person = PersonFactory.create(phone="0612345678", last_name="Tazi")

    update_with_version(
        person, 1, actor, audit_action=AuditAction.PATIENT_UPDATE, phone="0700000000"
    )

    event = AuditEvent.objects.get(action=AuditAction.PATIENT_UPDATE)
    assert event.actor == actor
    assert event.resource_id == str(person.pk)
    assert event.details == {
        "changes": [{"field": "phone", "old": "0612345678", "new": "0700000000"}]
    }


def test_d13_clinical_field_change_logs_name_only():
    doctor = UserFactory.create(role=Role.MEDECIN)
    memo = MemoFactory.create(doctor=doctor, diagnosis="Angine", title="Suivi")

    update_with_version(
        memo, 1, doctor, audit_action=AuditAction.RECORD_UPDATE, diagnosis="Otite", title="Revue"
    )

    event = AuditEvent.objects.get(action=AuditAction.RECORD_UPDATE)
    assert event.details["changes"] == [
        {"field": "diagnosis", "clinical": True},
        {"field": "title", "old": "Suivi", "new": "Revue"},
    ]
    stored = json.dumps(event.details)
    assert "Angine" not in stored
    assert "Otite" not in stored


def test_d13_unchanged_values_log_nothing():
    person = PersonFactory.create(phone="0612345678")

    update_with_version(
        person, 1, UserFactory.create(), audit_action=AuditAction.PATIENT_UPDATE, phone="0612345678"
    )

    assert AuditEvent.objects.count() == 0


def test_d13_update_without_audit_action_logs_nothing():
    person = PersonFactory.create()

    update_with_version(person, 1, UserFactory.create(), phone="0700000000")

    assert AuditEvent.objects.count() == 0


def test_d13_update_with_version_logs_change_in_same_transaction():
    person = PersonFactory.create()

    with pytest.raises(RuntimeError), transaction.atomic():
        update_with_version(
            person, 1, UserFactory.create(), audit_action=AuditAction.PATIENT_UPDATE, phone="07"
        )
        assert AuditEvent.objects.count() == 1
        raise RuntimeError("rollback")

    assert AuditEvent.objects.count() == 0
    person.refresh_from_db()
    assert person.version == 1


def test_d13_failed_update_rolls_back_audit_event():
    person = PersonFactory.create()

    with pytest.raises(StaleVersionError):
        update_with_version(
            person, 7, UserFactory.create(), audit_action=AuditAction.PATIENT_UPDATE, phone="07"
        )

    assert AuditEvent.objects.count() == 0


def test_d13_diff_serializes_foreign_keys_dates_and_decimals():
    from datetime import date
    from decimal import Decimal

    changes = diff_changes(
        "tests_support.person",
        {"born": date(2000, 1, 2), "fee": Decimal("1.00"), "doctor": None},
        {"born": date(2001, 1, 2), "fee": Decimal("2.50"), "doctor": None},
    )

    assert changes == [
        {"field": "born", "old": "2000-01-02", "new": "2001-01-02"},
        {"field": "fee", "old": "1.00", "new": "2.50"},
    ]

"""Endpoints exercised by the generated permission tests (CA-02, ENF-06).

Every task that adds an endpoint appends its cases here: one `EndpointCase` per (endpoint,
method). `test_ca02_matrix_generated` then runs each case for the four roles, alone and
combined (D-69: allowed if any role is), and asserts allowed → 2xx, forbidden → 403 in the
standard error format, anonymous → 401.

For `author` / `own` actions, give `make_object(owner)` and add the case twice, with
`scope="self"` (the record belongs to the caller) and `scope="other"` (it belongs to another
user): the second one must be refused even to the role that has the action. A write without
an object yet (e.g. booking on a doctor's agenda) gives `make_payload(owner)` instead.
"""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal

from rest_framework.permissions import SAFE_METHODS

from accounts.models import User
from common.permissions_matrix import MATRIX, Perm


@dataclass(frozen=True)
class EndpointCase:
    action: str
    method: Literal["get", "post", "put", "patch", "delete"]
    path: str  # "{obj}" is replaced by the id of the object built by make_object
    payload: dict[str, Any] | None = None
    make_object: Callable[[User], Any] | None = None
    scope: Literal["self", "other"] = "self"
    format: Literal["json", "multipart"] = "json"
    make_payload: Callable[[User], dict[str, Any]] | None = None  # built for the owner
    audio: bytes | None = None  # raw application/octet-stream body (T-51 dictation)

    @property
    def scoped(self) -> bool:
        return self.make_object is not None or self.make_payload is not None

    @property
    def id(self) -> str:
        suffix = f"-{self.scope}" if self.scoped else ""
        return f"{self.action}-{self.method.upper()}-{self.path}{suffix}"

    def allowed_for(self, role: str) -> bool:
        perm = MATRIX[self.action].perms[role]  # type: ignore[index]
        if perm == Perm.YES:
            return True
        if perm == Perm.READ:
            return self.method.upper() in SAFE_METHODS
        if perm in (Perm.AUTHOR, Perm.OWN):
            return not self.scoped or self.scope == "self"
        return False


def _memo(owner: User) -> Any:
    from tests_support.factories import MemoFactory

    return MemoFactory.create(doctor=owner)


def _person(owner: User) -> Any:
    from tests_support.factories import PersonFactory

    return PersonFactory.create()


def _account(owner: User) -> Any:
    """Another user's account: the Admin acts on it, never on its own (D-14)."""
    from accounts.tests.factories import UserFactory

    return UserFactory.create(role="MEDECIN")


def _inactive_account(owner: User) -> Any:
    from accounts.tests.factories import UserFactory

    return UserFactory.create(role="MEDECIN", is_active=False)


def _patient(owner: User) -> Any:
    from patients.tests.factories import PatientFactory

    return PatientFactory.create()


def _archived_patient(owner: User) -> Any:
    from patients.models import PatientStatus
    from patients.tests.factories import PatientFactory

    return PatientFactory.create(status=PatientStatus.ARCHIVED)


MERGE_SOURCE_ID = "11111111-2222-4333-8444-555555555555"


def _merge_target(owner: User) -> Any:
    """A kept file and, with a fixed id the payload names, the duplicate to absorb."""
    from patients.tests.factories import PatientFactory

    PatientFactory.create(id=MERGE_SOURCE_ID)
    return PatientFactory.create()


NEW_PATIENT = {
    "last_name": "Amrani",
    "first_name": "Youssef",
    "sex": "M",
    "birth_date": "1984-03-14",
    "phone": "0612345678",
}

NEW_ACCOUNT = {
    "email": "nouveau.compte@medicab.test",
    "first_name": "Salma",
    "last_name": "Bennani",
    "roles": ["SECRETAIRE"],
    "password": "Cabinet-Provisoire-2026",
}


def _closure(owner: User) -> Any:
    from settings_app.tests.factories import ClosureFactory

    return ClosureFactory.create()


def _act(owner: User) -> Any:
    from settings_app.tests.factories import ActFactory

    return ActFactory.create()


def _appointment_type(owner: User) -> Any:
    from settings_app.tests.factories import AppointmentTypeFactory

    return AppointmentTypeFactory.create()


NEW_CLOSURE = {
    "kind": "closure",
    "start_date": "2027-02-01",
    "end_date": "2027-02-02",
    "reason": "Travaux",
}
NEW_ACT = {"code": "ECG", "label": "Électrocardiogramme", "price": "150.00"}
NEW_APPOINTMENT_TYPE = {"label": "Téléconsultation", "default_duration": 15, "color": "teal"}
CLOSED_WEEK = {"days": [{"weekday": day, "is_open": False, "version": 1} for day in range(7)]}


def _scoped(
    action: str, method: Any, path: str, payload: dict[str, Any] | None = None
) -> list[EndpointCase]:
    return [
        EndpointCase(action, method, path, payload, make_object=_memo, scope=scope)
        for scope in ("self", "other")
    ]


# --- T-26: agenda -------------------------------------------------------------------------


def _agenda_doctor(owner: User) -> User:
    """The owner when it is a doctor (own scope), otherwise any doctor."""
    from accounts.models import Role
    from accounts.tests.factories import UserFactory

    return owner if owner.has_role(Role.MEDECIN) else UserFactory.create(role=Role.MEDECIN)


def _appointment_with(owner: User, status: str = "scheduled", past: bool = False) -> Any:
    from datetime import timedelta

    from django.utils import timezone

    from scheduling.tests.factories import AppointmentFactory, at, open_clinic

    open_clinic()
    start = timezone.now() - timedelta(hours=1) if past else at(10)
    return AppointmentFactory.create(
        doctor=_agenda_doctor(owner), status=status, start=start, end=start + timedelta(minutes=20)
    )


def _appointment(owner: User) -> Any:
    return _appointment_with(owner)


def _arrived_appointment(owner: User) -> Any:
    return _appointment_with(owner, "arrived")


def _in_consultation_appointment(owner: User) -> Any:
    return _appointment_with(owner, "in_consultation")


def _late_confirmed_appointment(owner: User) -> Any:
    return _appointment_with(owner, "confirmed", past=True)


def _new_appointment(owner: User) -> dict[str, Any]:
    from patients.tests.factories import PatientFactory
    from scheduling.tests.factories import at, open_clinic
    from settings_app.tests.factories import AppointmentTypeFactory

    open_clinic()
    return {
        "patient": str(PatientFactory.create().pk),
        "doctor": str(_agenda_doctor(owner).pk),
        "type": str(AppointmentTypeFactory.create().pk),
        "start": at(11).isoformat(),
    }


def _day_closing(owner: User) -> dict[str, Any]:
    appointment = _late_confirmed_appointment(owner)
    return {"items": [{"id": str(appointment.pk), "version": 1}]}


def _agenda_scoped(
    method: Any, path: str, payload: dict[str, Any] | None = None, **kwargs: Any
) -> list[EndpointCase]:
    kwargs.setdefault("make_object", _appointment)
    return [
        EndpointCase("appointments.manage", method, path, payload, scope=scope, **kwargs)
        for scope in ("self", "other")
    ]


AGENDA_DAYS = "start=2027-01-04&end=2027-01-10"
ANY_DOCTOR = "6f2a3c1e-0b4d-4e5f-8a9b-0c1d2e3f4a5b"
AVAILABILITY = f"/api/agenda/availability?doctor={ANY_DOCTOR}&{AGENDA_DAYS}"
WAITING = "waiting_room.manage"


# --- T-29 medical record (doctor only, §3.2, RG-30) -----------------------------------------


def _record_patient(owner: User) -> Any:
    from patients.tests.factories import PatientFactory

    return PatientFactory.create()


def _antecedent(owner: User) -> Any:
    from records.tests.factories import AntecedentFactory

    return AntecedentFactory.create()


def _allergy(owner: User) -> Any:
    from records.tests.factories import AllergyFactory

    return AllergyFactory.create()


def _treatment(owner: User) -> Any:
    from records.tests.factories import CurrentTreatmentFactory

    return CurrentTreatmentFactory.create()


def _attachment(owner: User) -> Any:
    from documents.tests.factories import AttachmentFactory

    return AttachmentFactory.create()


def _signed_download(owner: User) -> Any:
    """An attachment and a link issued to the caller (EF-24): `url_query` carries the token."""
    from types import SimpleNamespace

    from documents import links
    from documents.tests.factories import AttachmentFactory

    document = AttachmentFactory.create()
    token, _expires = links.make_token(document.pk, owner.pk)
    return SimpleNamespace(pk=document.pk, url_query=f"token={token}")


def _upload_payload(owner: User) -> dict[str, Any]:
    from django.core.files.uploadedfile import SimpleUploadedFile

    from documents.tests.factories import PDF_BYTES

    return {"file": SimpleUploadedFile("bilan.pdf", PDF_BYTES, "application/pdf")}


RECORD_VIEW = "records.view_clinical"
RECORD_EDIT = "records.edit_history"
RECORD_LISTS = [
    ("antecedents", _antecedent, {"type": "medical", "label": "Asthme"}),
    ("allergies", _allergy, {"substance": "Latex", "type": "other", "severity": "mild"}),
    ("treatments", _treatment, {"medication": "Ventoline", "start_date": "2026-01-05"}),
]


def _record_list_cases() -> list[EndpointCase]:
    cases: list[EndpointCase] = []
    for kind, make, payload in RECORD_LISTS:
        cases += [
            EndpointCase(
                RECORD_VIEW, "get", f"/api/patients/{{obj}}/{kind}", None, _record_patient
            ),
            EndpointCase(
                RECORD_EDIT, "post", f"/api/patients/{{obj}}/{kind}", payload, _record_patient
            ),
            EndpointCase(RECORD_VIEW, "get", f"/api/{kind}/{{obj}}", make_object=make),
            EndpointCase(RECORD_EDIT, "patch", f"/api/{kind}/{{obj}}", {"version": 1}, make),
            EndpointCase(RECORD_EDIT, "post", f"/api/{kind}/{{obj}}/archive", {"version": 1}, make),
        ]
    return cases


# --- T-30 consultations (§3.2: create, author-only draft/finalize/amend, RG-30) ---------------


def _draft(owner: User) -> Any:
    from consultations.tests.factories import ConsultationFactory

    return ConsultationFactory.create(doctor=owner)


def _finalized(owner: User) -> Any:
    from consultations.tests.factories import ConsultationFactory

    return ConsultationFactory.create(doctor=owner, status="finalized")


def _new_consultation(owner: User) -> dict[str, Any]:
    from patients.tests.factories import PatientFactory

    return {"patient": str(PatientFactory.create().pk)}


def _consultation_scoped(
    action: str, method: Any, path: str, payload: dict[str, Any], make_object: Any
) -> list[EndpointCase]:
    return [
        EndpointCase(action, method, path, payload, make_object, scope=scope)
        for scope in ("self", "other")
    ]


# --- T-37 prescriptions (§3.2: author-only drafts, validation and cancellation, RG-30) --------


def _prescription_draft(owner: User) -> Any:
    from prescriptions.tests.factories import PrescriptionFactory

    return PrescriptionFactory.create(consultation=_draft(owner))


def _prescription_with_line(owner: User) -> Any:
    from prescriptions.tests.factories import PrescriptionLineFactory

    return PrescriptionLineFactory.create(prescription=_prescription_draft(owner)).prescription


def _prescription_validated(owner: User) -> Any:
    from prescriptions.tests.factories import PrescriptionFactory, PrescriptionLineFactory

    prescription = PrescriptionFactory.create(consultation=_draft(owner), status="validated")
    PrescriptionLineFactory.create(prescription=prescription)
    return prescription


def _new_prescription(owner: User) -> dict[str, Any]:
    return {"consultation": str(_draft(owner).pk)}


def _own_template(owner: User) -> Any:
    from prescriptions.tests.factories import PrescriptionTemplateFactory

    return PrescriptionTemplateFactory.create(doctor=owner)


NEW_TEMPLATE_LINE = {"label": "Sérum physiologique", "posology": "2 fois par jour"}


def _prescription_scoped(
    action: str,
    method: Any,
    path: str,
    payload: dict[str, Any] | None = None,
    make_object: Any = None,
    make_payload: Any = None,
) -> list[EndpointCase]:
    return [
        EndpointCase(
            action, method, path, payload, make_object, scope=scope, make_payload=make_payload
        )
        for scope in ("self", "other")
    ]


# --- T-40 billing (§3.2: billing.view read for the Responsable, credit notes, EF-38) ----------


def _billing_act() -> Any:
    from settings_app.tests.factories import ActFactory

    return ActFactory.create()


def _invoice_draft(owner: User) -> Any:
    from billing import services
    from patients.tests.factories import PatientFactory

    return services.create_draft(None, PatientFactory.create(), lines=[{"act": _billing_act()}])


def _invoice_issued(owner: User) -> Any:
    from billing import services

    draft = _invoice_draft(owner)
    return services.issue(None, draft, draft.version)


def _payment(owner: User) -> Any:
    from datetime import date

    from billing import services

    invoice = _invoice_issued(owner)
    return services.record_payment(
        owner, invoice, amount=invoice.total, mode="cash", paid_on=date(2026, 1, 5)
    )


def _billing_patient(owner: User) -> Any:
    from patients.tests.factories import PatientFactory

    return PatientFactory.create()


def _new_invoice(owner: User) -> dict[str, Any]:
    from patients.tests.factories import PatientFactory

    return {
        "patient": str(PatientFactory.create().pk),
        "lines": [{"act": str(_billing_act().pk), "quantity": 1}],
    }


# --- T-53 AMO (EF-64, EF-65, D-60) -----------------------------------------------------------


def _rule(owner: User) -> Any:
    from settings_app.models import ReimbursementRule

    return ReimbursementRule.objects.create(
        act=_billing_act(), organism="CNSS", base="80.00", rate="70.00", ald_rate="100.00"
    )


def _new_rule(owner: User) -> dict[str, Any]:
    return {
        "act": str(_billing_act().pk),
        "organism": "CNOPS",
        "base": "80.00",
        "rate": "80.00",
        "ald_rate": "100.00",
    }


def _invoice_issued_covered(owner: User) -> Any:
    from billing import services
    from patients.tests.factories import PatientFactory

    patient = PatientFactory.create(coverage_organism="CNSS", registration_number="123456789")
    draft = services.create_draft(None, patient, lines=[{"act": _billing_act()}])
    return services.issue(None, draft, draft.version)


# --- T-46 sweep: the endpoints no earlier task registered (CA-02, ENF-06) ----------------------


def _medication(owner: User) -> Any:
    from prescriptions.tests.factories import MedicationFactory

    return MedicationFactory.create()


def _certificate(owner: User) -> Any:
    """A certificate issued in a consultation of a doctor (EF-42), printable by any doctor."""
    from documents import services

    consultation = _draft(_agenda_doctor(owner))
    return services.issue_document(
        consultation.doctor, consultation, "certificate_aptitude", purpose="la pratique du judo"
    )


SOAP_NOTES = {"notes": "Toux sèche depuis 3 jours, T° 38,2. Probable virose."}
AUDIO = b"RIFF fake recording, the ai-service is mocked"
NEW_CERTIFICATE = {"type": "certificate_aptitude", "purpose": "la pratique du football"}


ENDPOINT_CASES: list[EndpointCase] = [
    # T-08: account administration, Admin only (EF-08 → EF-11, D-40).
    EndpointCase("accounts.manage", "get", "/api/users"),
    EndpointCase("accounts.manage", "post", "/api/users", NEW_ACCOUNT),
    EndpointCase("accounts.manage", "get", "/api/users/{obj}", make_object=_account),
    EndpointCase(
        "accounts.manage",
        "patch",
        "/api/users/{obj}",
        {"first_name": "Salma", "version": 1},
        make_object=_account,
    ),
    EndpointCase(
        "accounts.manage",
        "post",
        "/api/users/{obj}/roles",
        {"roles": ["SECRETAIRE"], "version": 1},
        make_object=_account,
    ),
    EndpointCase(
        "accounts.manage", "post", "/api/users/{obj}/deactivate", {"version": 1}, _account
    ),
    EndpointCase(
        "accounts.manage",
        "post",
        "/api/users/{obj}/reactivate",
        {"version": 1},
        _inactive_account,
    ),
    EndpointCase("accounts.manage", "post", "/api/users/{obj}/unlock", {"version": 1}, _account),
    # T-10 probes (tests_support), one per permission kind.
    EndpointCase("audit.view", "get", "/api/_test/audit-probe"),
    EndpointCase("audit.view", "post", "/api/_test/audit-probe", {}),
    *_scoped("clinical_drafts.edit", "get", "/api/_test/draft-memos/{obj}"),
    *_scoped(
        "clinical_drafts.edit",
        "patch",
        "/api/_test/draft-memos/{obj}",
        {"title": "Revue", "version": 1},
    ),
    *_scoped("appointments.manage", "get", "/api/_test/agenda-memos/{obj}"),
    *_scoped(
        "appointments.manage",
        "patch",
        "/api/_test/agenda-memos/{obj}",
        {"title": "Revue", "version": 1},
    ),
    # T-11: audit log (read only for Responsable and Admin) and chatter (D-12).
    EndpointCase("audit.view", "get", "/api/audit/events"),
    EndpointCase("audit.view", "post", "/api/audit/events", {}),
    EndpointCase("audit.view", "get", "/api/audit/events/export"),
    EndpointCase("patients.view", "get", "/api/chatter/person/{obj}", make_object=_person),
    EndpointCase(
        "patients.manage",
        "post",
        "/api/chatter/person/{obj}",
        {"text": "Rappeler le patient"},
        make_object=_person,
    ),
    # T-22: patients (Médecin and Secrétaire, §3.2) and their chatter (D-12).
    EndpointCase("patients.view", "get", "/api/patients"),
    EndpointCase("patients.manage", "post", "/api/patients", NEW_PATIENT),
    EndpointCase("patients.view", "post", "/api/patients/duplicate-check", {"cin": "AB1"}),
    EndpointCase("patients.view", "get", "/api/patients/{obj}", make_object=_patient),
    EndpointCase(
        "patients.manage",
        "patch",
        "/api/patients/{obj}",
        {"city": "Rabat", "version": 1},
        make_object=_patient,
    ),
    EndpointCase(
        "patients.manage", "post", "/api/patients/{obj}/archive", {"version": 1}, _patient
    ),
    EndpointCase(
        "patients.manage", "post", "/api/patients/{obj}/restore", {"version": 1}, _archived_patient
    ),
    EndpointCase(
        "patients.merge",
        "post",
        "/api/patients/{obj}/merge",
        {"source_id": MERGE_SOURCE_ID, "source_version": 1, "version": 1, "confirm": True},
        make_object=_merge_target,
    ),
    EndpointCase("patients.view", "get", "/api/patients/{obj}/counts", make_object=_patient),
    EndpointCase("patients.view", "get", "/api/chatter/patient/{obj}", make_object=_patient),
    EndpointCase(
        "patients.manage",
        "post",
        "/api/chatter/patient/{obj}",
        {"text": "Rappeler le patient"},
        make_object=_patient,
    ),
    # T-13: launcher cards and systray bell, every role (D-04, D-42).
    EndpointCase("home.view", "get", "/api/home"),
    EndpointCase("home.view", "get", "/api/notifications"),
    # T-54 / T-55: Ctrl+K search (sections gated inside, EF-69) and the user's theme (EF-72).
    EndpointCase("home.view", "get", "/api/search", {"q": "alaoui"}),
    EndpointCase("home.view", "patch", "/api/auth/me/preferences", {"theme": "dark"}),
    # T-42 dashboards (EF-52 → EF-56): each allowed role gets its own activity dashboard.
    EndpointCase("dashboard.own_activity", "get", "/api/dashboards/activity"),
    EndpointCase("dashboard.financial", "get", "/api/dashboards/activity/export"),
    EndpointCase("dashboard.system_health", "get", "/api/dashboards/system-health"),
    # T-62 no-show forecast (EF-74, D-65 (6)): per appointment for the doctor and the secretary,
    # aggregates for the manager. Without a model both answer 200 « Prévision indisponible ».
    EndpointCase("prediction.noshow_view", "get", f"/api/predictions/noshow?{AGENDA_DAYS}"),
    EndpointCase("prediction.noshow_summary", "get", "/api/predictions/noshow/summary"),
    # T-24: clinic settings, Responsable only (§3.2, D-02, D-09).
    EndpointCase("settings.manage", "get", "/api/settings/clinic"),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/clinic",
        {"name": "Cabinet Al Amal", "version": 1},
        format="multipart",
    ),
    EndpointCase("settings.manage", "get", "/api/settings/opening-hours"),
    EndpointCase("settings.manage", "put", "/api/settings/opening-hours", CLOSED_WEEK),
    EndpointCase("settings.manage", "get", "/api/settings/closures"),
    EndpointCase("settings.manage", "post", "/api/settings/closures", NEW_CLOSURE),
    EndpointCase("settings.manage", "get", "/api/settings/closures/{obj}", make_object=_closure),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/closures/{obj}",
        {"reason": "Inventaire", "version": 1},
        make_object=_closure,
    ),
    EndpointCase(
        "settings.manage", "post", "/api/settings/closures/{obj}/cancel", {"version": 1}, _closure
    ),
    EndpointCase("settings.manage", "get", "/api/settings/appointment-types"),
    EndpointCase(
        "settings.manage", "post", "/api/settings/appointment-types", NEW_APPOINTMENT_TYPE
    ),
    EndpointCase(
        "settings.manage",
        "get",
        "/api/settings/appointment-types/{obj}",
        make_object=_appointment_type,
    ),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/appointment-types/{obj}",
        {"default_duration": 25, "version": 1},
        make_object=_appointment_type,
    ),
    EndpointCase("settings.manage", "get", "/api/settings/acts"),
    EndpointCase("settings.manage", "post", "/api/settings/acts", NEW_ACT),
    EndpointCase("settings.manage", "get", "/api/settings/acts/{obj}", make_object=_act),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/acts/{obj}",
        {"price": "220.00", "version": 1},
        make_object=_act,
    ),
    EndpointCase("settings.manage", "delete", "/api/settings/acts/{obj}", make_object=_act),
    # T-53: AMO reimbursement rules (EF-64, D-60), Responsable only.
    EndpointCase("settings.manage", "get", "/api/settings/reimbursement-rules"),
    EndpointCase(
        "settings.manage", "post", "/api/settings/reimbursement-rules", make_payload=_new_rule
    ),
    EndpointCase(
        "settings.manage", "get", "/api/settings/reimbursement-rules/{obj}", make_object=_rule
    ),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/reimbursement-rules/{obj}",
        {"rate": "75.00", "version": 1},
        make_object=_rule,
    ),
    EndpointCase("settings.manage", "get", "/api/settings/doctors"),
    EndpointCase("settings.manage", "get", "/api/settings/doctors/{obj}", make_object=_account),
    EndpointCase(
        "settings.manage",
        "patch",
        "/api/settings/doctors/{obj}",
        {"inpe": "123456789"},
        make_object=_account,
        format="multipart",
    ),
    # T-26: agenda (§3.2: view; book on one's own agenda for a doctor; waiting room).
    EndpointCase("agenda.view", "get", "/api/appointments"),
    EndpointCase("agenda.view", "get", f"/api/appointments/calendar?{AGENDA_DAYS}"),
    EndpointCase("agenda.view", "get", AVAILABILITY),
    EndpointCase("agenda.view", "get", "/api/appointment-types"),
    EndpointCase("agenda.view", "get", "/api/agenda/doctors"),
    EndpointCase("agenda.view", "get", "/api/appointments/{obj}", make_object=_appointment),
    *_agenda_scoped("post", "/api/appointments", make_object=None, make_payload=_new_appointment),
    *_agenda_scoped("patch", "/api/appointments/{obj}", {"reason": "Contrôle", "version": 1}),
    *_agenda_scoped("post", "/api/appointments/{obj}/confirm", {"version": 1}),
    *_agenda_scoped(
        "post", "/api/appointments/{obj}/cancel", {"reason": "Empêchement", "version": 1}
    ),
    EndpointCase(WAITING, "post", "/api/appointments/{obj}/arrive", {"version": 1}, _appointment),
    EndpointCase(
        WAITING, "post", "/api/appointments/{obj}/call", {"version": 1}, _arrived_appointment
    ),
    EndpointCase(
        WAITING,
        "post",
        "/api/appointments/{obj}/complete",
        {"version": 1},
        _in_consultation_appointment,
    ),
    EndpointCase(
        WAITING,
        "post",
        "/api/appointments/{obj}/no-show",
        {"version": 1},
        _late_confirmed_appointment,
    ),
    EndpointCase(WAITING, "get", "/api/appointments/day-closing"),
    EndpointCase(WAITING, "post", "/api/appointments/day-closing", make_payload=_day_closing),
    # T-29: medical record, attachments, chronology, vitals, export (EF-19 → EF-24, D-15).
    EndpointCase(RECORD_VIEW, "get", "/api/patients/{obj}/record", make_object=_record_patient),
    EndpointCase(RECORD_VIEW, "get", "/api/patients/{obj}/timeline", make_object=_record_patient),
    EndpointCase(RECORD_VIEW, "get", "/api/patients/{obj}/vitals", make_object=_record_patient),
    *_record_list_cases(),
    EndpointCase(
        RECORD_VIEW, "get", "/api/patients/{obj}/attachments", make_object=_record_patient
    ),
    EndpointCase(
        RECORD_EDIT,
        "post",
        "/api/patients/{obj}/attachments",
        make_object=_record_patient,
        format="multipart",
        make_payload=_upload_payload,
    ),
    EndpointCase(RECORD_VIEW, "post", "/api/documents/{obj}/download-link", None, _attachment),
    EndpointCase(RECORD_VIEW, "get", "/api/documents/{obj}/download", make_object=_signed_download),
    EndpointCase(RECORD_EDIT, "post", "/api/documents/{obj}/archive", {"version": 1}, _attachment),
    EndpointCase(
        "patients.export_record", "get", "/api/patients/{obj}/export", make_object=_record_patient
    ),
    EndpointCase(
        "patients.export_record",
        "get",
        "/api/patients/{obj}/export/pdf",
        make_object=_record_patient,
    ),
    # T-30: consultations (EF-33 -> EF-37, RG-16).
    EndpointCase(RECORD_VIEW, "get", "/api/consultations"),
    EndpointCase(RECORD_VIEW, "get", "/api/consultations/{obj}", make_object=_draft),
    EndpointCase(
        "consultations.create", "post", "/api/consultations", make_payload=_new_consultation
    ),
    *_consultation_scoped(
        "clinical_drafts.edit",
        "patch",
        "/api/consultations/{obj}",
        {"visit_reason": "Fièvre", "version": 1},
        _draft,
    ),
    *_consultation_scoped(
        "clinical_documents.finalize",
        "post",
        "/api/consultations/{obj}/finalize",
        {"version": 1},
        _draft,
    ),
    *_consultation_scoped(
        "clinical_documents.amend",
        "post",
        "/api/consultations/{obj}/amendments",
        {"text": "Correction du diagnostic.", "motive": "Erreur de saisie"},
        _finalized,
    ),
    # T-37: prescriptions (EF-39, EF-40, EF-44, RG-17, RG-18).
    EndpointCase(RECORD_VIEW, "get", "/api/prescriptions"),
    EndpointCase(RECORD_VIEW, "get", "/api/prescriptions/{obj}", make_object=_prescription_draft),
    *_prescription_scoped(
        "clinical_drafts.edit", "post", "/api/prescriptions", make_payload=_new_prescription
    ),
    *_prescription_scoped(
        "clinical_drafts.edit",
        "patch",
        "/api/prescriptions/{obj}",
        {"version": 1, "lines": []},
        _prescription_draft,
    ),
    *_prescription_scoped(
        "clinical_documents.finalize",
        "post",
        "/api/prescriptions/{obj}/validate",
        {"version": 1},
        _prescription_with_line,
    ),
    *_prescription_scoped(
        "clinical_documents.amend",
        "post",
        "/api/prescriptions/{obj}/cancel",
        {"version": 1, "reason": "Erreur de saisie"},
        _prescription_draft,
    ),
    *_prescription_scoped(
        "clinical_drafts.edit",
        "post",
        "/api/prescriptions/{obj}/renew",
        {},
        _prescription_validated,
    ),
    EndpointCase("clinical_drafts.edit", "get", "/api/medications"),
    EndpointCase("clinical_drafts.edit", "get", "/api/prescription-templates"),
    EndpointCase(
        "clinical_drafts.edit",
        "post",
        "/api/prescription-templates",
        {"name": "Rhinite", "lines": [NEW_TEMPLATE_LINE]},
    ),
    # Another doctor's favorite is not found (404, queryset scoped to the caller): "self" only;
    # the scoping is tested in prescriptions.tests.
    EndpointCase(
        "clinical_drafts.edit",
        "get",
        "/api/prescription-templates/{obj}",
        make_object=_own_template,
    ),
    EndpointCase(
        "clinical_drafts.edit",
        "patch",
        "/api/prescription-templates/{obj}",
        {"version": 1, "name": "Renommé"},
        _own_template,
    ),
    EndpointCase(
        "clinical_drafts.edit",
        "post",
        "/api/prescription-templates/{obj}/archive",
        {"version": 1},
        _own_template,
    ),
    # T-40: billing (EF-38, EF-45 → EF-51, RG-20 → RG-25).
    EndpointCase("billing.view", "get", "/api/invoices"),
    EndpointCase("billing.view", "get", "/api/invoices/summary"),
    EndpointCase("billing.view", "get", "/api/invoices/{obj}", make_object=_invoice_draft),
    EndpointCase("billing.view", "get", "/api/invoices/{obj}/pdf", make_object=_invoice_issued),
    EndpointCase("billing.manage", "post", "/api/invoices", make_payload=_new_invoice),
    EndpointCase("billing.manage", "patch", "/api/invoices/{obj}", {"version": 1}, _invoice_draft),
    EndpointCase(
        "billing.manage", "post", "/api/invoices/{obj}/issue", {"version": 1}, _invoice_draft
    ),
    EndpointCase(
        "billing.manage", "post", "/api/invoices/{obj}/archive", {"version": 1}, _invoice_draft
    ),
    EndpointCase(
        "billing.manage",
        "post",
        "/api/invoices/{obj}/payments",
        {"amount": "10.00", "mode": "cash"},
        _invoice_issued,
    ),
    EndpointCase(
        "billing.issue_credit_note",
        "post",
        "/api/invoices/{obj}/credit-notes",
        {"amount": "10.00", "reason": "Erreur de tarif"},
        _invoice_issued,
    ),
    EndpointCase("billing.view", "get", "/api/payments/{obj}/receipt", make_object=_payment),
    # T-53: AMO simulation and care sheet, doctor and secretary (D-60, D-10).
    EndpointCase(
        "billing.manage", "get", "/api/invoices/{obj}/amo-simulation", make_object=_invoice_draft
    ),
    EndpointCase(
        "billing.manage",
        "get",
        "/api/invoices/{obj}/care-sheet",
        make_object=_invoice_issued_covered,
    ),
    EndpointCase("billing.manage", "get", "/api/billing/acts"),
    EndpointCase(
        "billing.view", "get", "/api/billing/patients/{obj}", make_object=_billing_patient
    ),
    EndpointCase("billing.view", "get", "/api/billing/cash-closing"),
    EndpointCase("billing.view", "get", "/api/billing/cash-closing/pdf"),
    *_consultation_scoped(
        "clinical_documents.finalize",
        "post",
        "/api/consultations/{obj}/finalize-and-invoice",
        {"version": 1},
        _draft,
    ),
    # T-46: endpoints no earlier task registered.
    EndpointCase("audit.view", "get", "/api/audit/facets"),
    # ai.use is « Oui » for every doctor (§3.2); the draft itself must be the caller's
    # (clinical_drafts.edit): another doctor's draft is refused in common/tests/test_idor.py.
    EndpointCase("ai.use", "post", "/api/consultations/{obj}/ai/soap-draft", SOAP_NOTES, _draft),
    EndpointCase(
        "ai.use", "post", "/api/consultations/{obj}/ai/transcribe", make_object=_draft, audio=AUDIO
    ),
    # T-52: the record summary (IA-F3); a draft without history never calls the model.
    EndpointCase("ai.use", "post", "/api/consultations/{obj}/ai/summary", {}, _draft),
    EndpointCase(
        RECORD_VIEW, "get", "/api/prescriptions/{obj}/pdf", make_object=_prescription_validated
    ),
    EndpointCase("clinical_drafts.edit", "get", "/api/medications/{obj}", make_object=_medication),
    EndpointCase(RECORD_VIEW, "get", "/api/consultations/{obj}/documents", make_object=_draft),
    *_consultation_scoped(
        "clinical_documents.finalize",
        "post",
        "/api/consultations/{obj}/documents",
        NEW_CERTIFICATE,
        _draft,
    ),
    EndpointCase(RECORD_VIEW, "get", "/api/documents/{obj}/pdf", make_object=_certificate),
]

"""T-46 / ENF-06: direct object access by UUID. Another doctor's draft or another patient's
attachment, reached by its id, is refused (403) or not found (404); never served, never 500.

The role half of the matrix is generated in `test_permissions_generated`; these tests cover the
ownership and scoping rules a role check alone cannot see.
"""

from collections.abc import Callable, Iterator
from typing import Any

import pytest
import respx
from django.conf import settings
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from consultations.models import Consultation, ConsultationStatus
from consultations.tests.factories import ConsultationFactory
from documents import links
from documents import services as document_services
from documents.models import Document
from documents.tests.factories import AttachmentFactory
from patients.models import Patient
from patients.tests.factories import PatientFactory
from prescriptions.models import Prescription, PrescriptionStatus
from prescriptions.tests.factories import (
    PrescriptionFactory,
    PrescriptionLineFactory,
    PrescriptionTemplateFactory,
)

pytestmark = pytest.mark.django_db

UNKNOWN_ID = "0f1e2d3c-4b5a-4968-8776-655443322110"
NON_DOCTOR_ROLES = [Role.SECRETAIRE, Role.RESPONSABLE, Role.ADMIN]
CERTIFICATE = {"type": "certificate_aptitude", "purpose": "la pratique du football"}


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def colleague() -> User:
    return UserFactory.create(role=Role.MEDECIN)


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def build(user: User) -> APIClient:
        api = APIClient()
        api.force_authenticate(user)
        return api

    return build


@pytest.fixture
def ai_service() -> Iterator[respx.MockRouter]:
    with respx.mock(assert_all_called=False) as router:
        router.post(f"{settings.AI_SERVICE_URL}/v1/soap-draft")
        router.post(f"{settings.AI_SERVICE_URL}/v1/patient-summary")
        yield router


def _consultation(doctor: User, **kwargs: Any) -> Consultation:
    return ConsultationFactory.create(doctor=doctor, **kwargs)


# --- Another doctor's consultation draft (§3.2 « Auteur », RG-16) ---------------------------

CONSULTATION_WRITES = [
    ("patch", "", {"visit_reason": "Fièvre"}),
    ("post", "/finalize", {}),
    ("post", "/ai/soap-draft", {"notes": "Toux sèche depuis 3 jours."}),
    ("post", "/ai/summary", {}),
    ("post", "/documents", CERTIFICATE),
]


@pytest.mark.parametrize(("method", "suffix", "body"), CONSULTATION_WRITES)
def test_enf06_doctor_cannot_act_on_another_doctors_consultation_draft(
    client_for: Callable[[User], APIClient],
    doctor: User,
    colleague: User,
    ai_service: respx.MockRouter,
    method: str,
    suffix: str,
    body: dict[str, Any],
) -> None:
    draft = _consultation(colleague)
    url = f"/api/consultations/{draft.pk}{suffix}"

    response = getattr(client_for(doctor), method)(
        url, {**body, "version": draft.version}, format="json"
    )

    assert response.status_code == 403, response.content
    assert response.json()["code"] == "permission_denied"
    draft.refresh_from_db()
    assert (draft.status, draft.version, draft.visit_reason) == (
        ConsultationStatus.DRAFT,
        1,
        "Toux depuis 3 jours",
    )
    assert not Document.objects.filter(consultation=draft).exists()
    assert not ai_service.calls  # nothing of the colleague's patient left for the AI


def test_enf06_doctor_cannot_dictate_into_another_doctors_consultation_draft(
    client_for: Callable[[User], APIClient],
    doctor: User,
    colleague: User,
    ai_service: respx.MockRouter,
) -> None:
    draft = _consultation(colleague)

    response = client_for(doctor).post(
        f"/api/consultations/{draft.pk}/ai/transcribe",
        b"RIFF fake recording",
        content_type="application/octet-stream",
    )

    assert response.status_code == 403, response.content
    assert response.json()["code"] == "permission_denied"
    assert not ai_service.calls  # the audio never leaves Django (T-51)


def test_enf06_patch_cannot_reassign_own_draft_to_another_doctor_or_patient(
    client_for: Callable[[User], APIClient], doctor: User, colleague: User
) -> None:
    draft = _consultation(doctor)
    patient = draft.patient
    stranger = PatientFactory.create()

    response = client_for(doctor).patch(
        f"/api/consultations/{draft.pk}",
        {
            "visit_reason": "Fièvre",
            "doctor": str(colleague.pk),
            "patient": str(stranger.pk),
            "version": draft.version,
        },
        format="json",
    )

    assert response.status_code == 200, response.content
    draft.refresh_from_db()
    assert (draft.doctor_id, draft.patient_id, draft.visit_reason) == (
        doctor.pk,
        patient.pk,
        "Fièvre",
    )


# --- Another doctor's prescription draft and favorites (§3.2 « Auteur », RG-17) -------------

PRESCRIPTION_WRITES = [
    ("patch", "", {"lines": []}),
    ("post", "/validate", {}),
    ("post", "/cancel", {"reason": "Erreur de saisie"}),
]


@pytest.mark.parametrize(("method", "suffix", "body"), PRESCRIPTION_WRITES)
def test_enf06_doctor_cannot_act_on_another_doctors_prescription_draft(
    client_for: Callable[[User], APIClient],
    doctor: User,
    colleague: User,
    method: str,
    suffix: str,
    body: dict[str, Any],
) -> None:
    draft: Prescription = PrescriptionLineFactory.create(
        prescription=PrescriptionFactory.create(consultation=_consultation(colleague))
    ).prescription

    response = getattr(client_for(doctor), method)(
        f"/api/prescriptions/{draft.pk}{suffix}", {**body, "version": draft.version}, format="json"
    )

    assert response.status_code == 403, response.content
    assert response.json()["code"] == "permission_denied"
    draft.refresh_from_db()
    assert (draft.status, draft.version, draft.lines.count()) == (PrescriptionStatus.DRAFT, 1, 1)


@pytest.mark.parametrize(
    ("method", "suffix", "body"),
    [("get", "", None), ("patch", "", {"name": "Volé", "version": 1}), ("post", "/archive", {})],
)
def test_enf06_another_doctors_prescription_template_is_not_found(
    client_for: Callable[[User], APIClient],
    doctor: User,
    colleague: User,
    method: str,
    suffix: str,
    body: dict[str, Any] | None,
) -> None:
    template = PrescriptionTemplateFactory.create(doctor=colleague, name="Rhinite")

    response = getattr(client_for(doctor), method)(
        f"/api/prescription-templates/{template.pk}{suffix}", body, format="json"
    )

    assert response.status_code == 404, response.content
    template.refresh_from_db()
    assert (template.name, template.is_archived) == ("Rhinite", False)


# --- Another patient's attachment by UUID (EF-24, RG-30) ------------------------------------


@pytest.fixture
def two_attachments() -> tuple[Document, Document]:
    return AttachmentFactory.create(), AttachmentFactory.create()


def test_enf06_signed_link_of_one_patients_attachment_does_not_open_another_patients(
    client_for: Callable[[User], APIClient],
    doctor: User,
    two_attachments: tuple[Document, Document],
) -> None:
    mine, theirs = two_attachments
    token, _expires = links.make_token(mine.pk, doctor.pk)

    response = client_for(doctor).get(f"/api/documents/{theirs.pk}/download?token={token}")

    assert response.status_code == 403
    assert response.json()["code"] == "link_invalid"
    assert bytes(theirs.content) not in response.content


@pytest.mark.parametrize("role", NON_DOCTOR_ROLES)
def test_enf06_non_doctor_with_a_doctors_signed_link_is_refused(
    client_for: Callable[[User], APIClient], doctor: User, role: str
) -> None:
    attachment = AttachmentFactory.create()
    token, _expires = links.make_token(attachment.pk, doctor.pk)

    response = client_for(UserFactory.create(role=role)).get(
        f"/api/documents/{attachment.pk}/download?token={token}"
    )

    assert response.status_code == 403
    assert response.json()["code"] == "permission_denied"


def test_enf06_attachments_list_of_a_patient_never_includes_another_patients(
    client_for: Callable[[User], APIClient],
    doctor: User,
    two_attachments: tuple[Document, Document],
) -> None:
    mine, _theirs = two_attachments

    response = client_for(doctor).get(f"/api/patients/{mine.patient_id}/attachments")

    assert response.status_code == 200
    assert [row["id"] for row in response.json()["results"]] == [str(mine.pk)]


def test_enf06_attachment_is_not_served_by_the_generated_document_pdf_route(
    client_for: Callable[[User], APIClient], doctor: User
) -> None:
    """The print route serves certificates and letters only: an attachment id is a 404, so
    its bytes are reachable through a signed link only (EF-24)."""
    attachment = AttachmentFactory.create()

    response = client_for(doctor).get(f"/api/documents/{attachment.pk}/pdf")

    assert response.status_code == 404
    assert bytes(attachment.content) not in response.content


def test_enf06_consultation_documents_list_is_scoped_to_its_consultation(
    client_for: Callable[[User], APIClient], doctor: User
) -> None:
    patient: Patient = PatientFactory.create()
    issued_in = _consultation(doctor, patient=patient)
    other = _consultation(doctor, patient=patient)
    certificate = document_services.issue_document(
        doctor, issued_in, "certificate_aptitude", purpose="la pratique du judo"
    )
    api = client_for(doctor)

    own = api.get(f"/api/consultations/{issued_in.pk}/documents").json()["results"]
    elsewhere = api.get(f"/api/consultations/{other.pk}/documents").json()["results"]

    assert [row["id"] for row in own] == [str(certificate.pk)]
    assert elsewhere == []


# --- Unknown or malformed ids: 404 in the standard format, never a 500 ----------------------

DETAIL_ROUTES = [
    "/api/patients/{id}",
    "/api/patients/{id}/record",
    "/api/consultations/{id}",
    "/api/consultations/{id}/documents",
    "/api/prescriptions/{id}",
    "/api/prescriptions/{id}/pdf",
    "/api/medications/{id}",
    "/api/antecedents/{id}",
    "/api/documents/{id}/pdf",
    "/api/appointments/{id}",
    "/api/invoices/{id}",
    "/api/payments/{id}/receipt",
]


@pytest.mark.parametrize("route", DETAIL_ROUTES)
@pytest.mark.parametrize("object_id", [UNKNOWN_ID, "pas-un-uuid"])
def test_enf06_unknown_or_malformed_id_is_404_not_500(
    client_for: Callable[[User], APIClient], doctor: User, route: str, object_id: str
) -> None:
    response = client_for(doctor).get(route.format(id=object_id))

    assert response.status_code == 404, response.content
    assert response.json()["code"] == "not_found"

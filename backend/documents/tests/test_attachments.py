"""Medical attachments (EF-24): type and size checks, signed 5-minute download, RG-27, D-13."""

import time
from collections.abc import Callable
from datetime import datetime
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from audit.models import AuditAction, AuditEvent
from documents import links
from documents.files import TYPE_MISMATCH
from documents.models import MAX_ATTACHMENT_BYTES, Document, DocumentStatus
from documents.tests.factories import PDF_BYTES, AttachmentFactory
from patients.models import Patient, PatientStatus
from patients.tests.factories import PatientFactory

pytestmark = pytest.mark.django_db

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 64
EXE_BYTES = b"MZ\x90\x00" + b"\x00" * 64
_real_time = time.time  # kept before a test moves the clock


def _now() -> float:
    return _real_time()


def _upload(
    client: APIClient,
    patient: Patient,
    name: str,
    content: bytes,
    content_type: str = "application/octet-stream",
    **fields: Any,
) -> Any:
    file = SimpleUploadedFile(name, content, content_type=content_type)
    return client.post(
        f"/api/patients/{patient.pk}/attachments", {"file": file, **fields}, format="multipart"
    )


def _link(client: APIClient, document_id: Any) -> Any:
    return client.post(f"/api/documents/{document_id}/download-link")


# --- Upload checks --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "content", "media_type"),
    [
        ("compte-rendu.pdf", PDF_BYTES, "application/pdf"),
        ("radio.JPG", JPEG_BYTES, "image/jpeg"),
        ("radio.jpeg", JPEG_BYTES, "image/jpeg"),
        ("ecg.png", PNG_BYTES, "image/png"),
    ],
)
def test_ef24_accepts_pdf_jpg_png(
    doctor_client: APIClient,
    doctor: User,
    patient: Patient,
    name: str,
    content: bytes,
    media_type: str,
) -> None:
    response = _upload(doctor_client, patient, name, content, media_type, title="Examen")

    assert response.status_code == 201, response.data
    assert response.data["media_type"] == media_type
    assert response.data["size"] == len(content)
    assert response.data["title"] == "Examen"
    assert response.data["author"] == doctor.pk
    assert "content" not in response.data
    document = Document.objects.get(pk=response.data["id"])
    assert bytes(document.content) == content


@pytest.mark.parametrize(
    ("name", "content"),
    [
        ("ordonnance.pdf", EXE_BYTES),  # an executable renamed .pdf
        ("photo.png", PDF_BYTES),  # a real PDF called .png
        ("scan.pdf", PNG_BYTES),  # a real PNG called .pdf
        ("page.pdf", b"<html><script>alert(1)</script></html>"),
    ],
)
def test_ef24_rejects_wrong_file_type_with_right_extension(
    doctor_client: APIClient, patient: Patient, name: str, content: bytes
) -> None:
    response = _upload(doctor_client, patient, name, content)

    assert response.status_code == 400
    assert response.data["fields"]["file"] == [TYPE_MISMATCH]
    assert not Document.objects.exists()


@pytest.mark.parametrize("name", ["virus.exe", "image.gif", "sans-extension", "page.svg"])
def test_ef24_rejects_other_extensions(
    doctor_client: APIClient, patient: Patient, name: str
) -> None:
    response = _upload(doctor_client, patient, name, PDF_BYTES)

    assert response.status_code == 400
    assert response.data["fields"]["file"] == ["Choisissez un fichier PDF, JPG ou PNG."]


def test_ef24_rejects_a_declared_type_that_differs_from_the_real_one(
    doctor_client: APIClient, patient: Patient
) -> None:
    response = _upload(doctor_client, patient, "photo.png", PNG_BYTES, "application/pdf")

    assert response.status_code == 400
    assert "file" in response.data["fields"]


def test_ef24_rejects_an_empty_file(doctor_client: APIClient, patient: Patient) -> None:
    response = _upload(doctor_client, patient, "vide.pdf", b"")

    assert response.status_code == 400
    assert "file" in response.data["fields"]
    assert not Document.objects.exists()


def test_ef24_accepts_exactly_10_mb_and_rejects_one_byte_more(
    doctor_client: APIClient, patient: Patient
) -> None:
    exact = PDF_BYTES + b"0" * (MAX_ATTACHMENT_BYTES - len(PDF_BYTES))

    accepted = _upload(doctor_client, patient, "gros.pdf", exact)
    refused = _upload(doctor_client, patient, "trop-gros.pdf", exact + b"0")

    assert accepted.status_code == 201
    assert accepted.data["size"] == 10 * 1024 * 1024
    assert refused.status_code == 400
    assert refused.data["fields"]["file"] == [
        "Le fichier dépasse 10 Mo. Choisissez un fichier plus léger."
    ]
    assert Document.objects.count() == 1


def test_ef24_upload_rejects_11_mb_file_server_side(
    doctor_client: APIClient, patient: Patient
) -> None:
    eleven_mb = PDF_BYTES + b"0" * (11 * 1024 * 1024 - len(PDF_BYTES))

    response = _upload(doctor_client, patient, "examen.pdf", eleven_mb)

    assert response.status_code == 400
    assert response.data["fields"]["file"][0].startswith("Le fichier dépasse 10 Mo.")
    assert not Document.objects.exists()


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("../../etc/passwd.pdf", "passwd.pdf"),
        ("C:\\Users\\x\\bilan sanguin.pdf", "bilan_sanguin.pdf"),
        ("a<b>|c?*.pdf", "abc.pdf"),
    ],
)
def test_ef24_file_name_is_reduced_to_a_safe_base_name(
    doctor_client: APIClient, patient: Patient, name: str, expected: str
) -> None:
    response = _upload(doctor_client, patient, name, PDF_BYTES)

    assert response.status_code == 201, response.data
    assert response.data["file_name"] == expected
    assert response.data["title"] == expected.rsplit(".", 1)[0]


def test_ef24_upload_on_unknown_patient_returns_404(doctor_client: APIClient) -> None:
    file = SimpleUploadedFile("a.pdf", PDF_BYTES)
    response = doctor_client.post(
        "/api/patients/00000000-0000-4000-8000-000000000000/attachments",
        {"file": file},
        format="multipart",
    )

    assert response.status_code == 404


def test_d13_upload_is_audited_without_content(doctor_client: APIClient, patient: Patient) -> None:
    response = _upload(doctor_client, patient, "secret-diagnostic.pdf", PDF_BYTES, title="VIH")

    event = AuditEvent.objects.get(action=AuditAction.RECORD_UPDATE)
    assert event.resource_type == "documents.document"
    assert event.resource_id == response.data["id"]
    assert "VIH" not in str(event.details)
    assert "secret-diagnostic" not in str(event.details)
    assert all(change["clinical"] for change in event.details["changes"])


# --- Listing and archive (RG-27) ------------------------------------------------------------


def test_ef24_list_shows_active_attachments_without_their_bytes(
    doctor_client: APIClient, patient: Patient
) -> None:
    active = AttachmentFactory.create(patient=patient)
    AttachmentFactory.create(patient=patient, status=DocumentStatus.ARCHIVED)
    AttachmentFactory.create()  # another patient

    listed = doctor_client.get(f"/api/patients/{patient.pk}/attachments")
    everything = doctor_client.get(f"/api/patients/{patient.pk}/attachments?include_archived=1")

    assert [d["id"] for d in listed.data["results"]] == [str(active.pk)]
    assert "content" not in listed.data["results"][0]
    assert everything.data["count"] == 2


def test_rg27_archive_document_keeps_it_and_checks_the_version(
    doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = f"/api/documents/{document.pk}/archive"

    stale = doctor_client.post(url, {"version": 7}, format="json")
    archived = doctor_client.post(url, {"version": 1}, format="json")
    again = doctor_client.post(url, {"version": 2}, format="json")

    assert stale.status_code == 409
    assert archived.status_code == 200
    assert archived.data["status"] == "archived"
    assert again.status_code == 400
    assert again.data["code"] == "already_archived"
    assert Document.objects.filter(pk=document.pk).exists()


@pytest.mark.parametrize("status", [PatientStatus.ARCHIVED, PatientStatus.MERGED])
def test_ef16_ef17_document_of_a_read_only_patient_cannot_be_archived(
    doctor_client: APIClient, status: str
) -> None:
    target = PatientFactory.create() if status == PatientStatus.MERGED else None
    document = AttachmentFactory.create(
        patient=PatientFactory.create(status=status, merged_into=target)
    )

    response = doctor_client.post(
        f"/api/documents/{document.pk}/archive", {"version": 1}, format="json"
    )

    assert response.status_code == 400
    assert response.data["code"] == f"patient_{status}"
    document.refresh_from_db()
    assert document.status == DocumentStatus.ACTIVE


# --- Signed download (EF-24) ----------------------------------------------------------------


def test_ef24_signed_url_downloads_within_5_min(doctor_client: APIClient, patient: Patient) -> None:
    document = AttachmentFactory.create(patient=patient, file_name="bilan sanguin é.pdf")
    before = time.time()

    link = _link(doctor_client, document.pk)
    after = time.time()
    response = doctor_client.get(link.data["url"])

    assert link.status_code == 200
    assert link.data["url"].startswith(f"/api/documents/{document.pk}/download?token=")
    expires = link.data["expires_at"]
    expires_at = datetime.fromisoformat(expires).timestamp()
    assert before + 300 <= expires_at <= after + 300
    assert response.status_code == 200
    assert response.content == PDF_BYTES
    assert response["Content-Type"] == "application/pdf"
    assert response["Content-Disposition"].startswith("attachment;")
    assert "filename*=utf-8''bilan%20sanguin%20%C3%A9.pdf" in response["Content-Disposition"]
    assert response["X-Content-Type-Options"] == "nosniff"
    assert response["Cache-Control"] == "no-store"


def test_ef24_download_answers_a_client_asking_for_the_file_type(
    doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = _link(doctor_client, document.pk).data["url"]

    response = doctor_client.get(url, HTTP_ACCEPT="application/pdf")

    assert response.status_code == 200
    assert response.content == PDF_BYTES


def test_ef24_expired_url_rejected(
    doctor_client: APIClient, doctor: User, patient: Patient, monkeypatch: pytest.MonkeyPatch
) -> None:
    document = AttachmentFactory.create(patient=patient)
    with monkeypatch.context() as past:
        past.setattr(time, "time", lambda: _now() - 301)
        token, _expires = links.make_token(document.pk, doctor.pk)

    response = doctor_client.get(
        f"/api/documents/{document.pk}/download?token={token}", HTTP_ACCEPT="application/pdf"
    )

    assert response.status_code == 403
    assert response["Content-Type"] == "application/json"
    assert response.json()["code"] == "link_expired"
    assert response.json()["message"] == links.LINK_EXPIRED


def test_ef24_url_still_valid_just_before_5_min(
    doctor_client: APIClient, doctor: User, patient: Patient, monkeypatch: pytest.MonkeyPatch
) -> None:
    document = AttachmentFactory.create(patient=patient)
    with monkeypatch.context() as past:
        past.setattr(time, "time", lambda: _now() - 295)
        token, _expires = links.make_token(document.pk, doctor.pk)

    response = doctor_client.get(f"/api/documents/{document.pk}/download?token={token}")

    assert response.status_code == 200


def test_ef24_tampered_or_missing_token_rejected(
    doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = _link(doctor_client, document.pk).data["url"]
    other = AttachmentFactory.create(patient=patient)

    tampered = doctor_client.get(url[:-2] + ("AA" if not url.endswith("AA") else "BB"))
    other_document = doctor_client.get(url.replace(str(document.pk), str(other.pk)))
    missing = doctor_client.get(f"/api/documents/{document.pk}/download")

    assert tampered.status_code == 403
    assert tampered.data["code"] == "link_invalid"
    assert other_document.status_code == 403
    assert other_document.data["code"] == "link_invalid"
    assert missing.status_code == 400
    assert "token" in missing.data["fields"]


def test_ef24_link_of_another_user_rejected(
    client_for: Callable[[User], APIClient], doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = _link(doctor_client, document.pk).data["url"]
    colleague = client_for(UserFactory.create(role=Role.MEDECIN))

    response = colleague.get(url)

    assert response.status_code == 403
    assert response.data["code"] == "link_invalid"


def test_ef24_link_refused_when_signer_lost_access(
    client_for: Callable[[User], APIClient], doctor: User, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = _link(client_for(doctor), document.pk).data["url"]
    doctor.roles = [Role.SECRETAIRE]
    doctor.save(update_fields=["roles"])

    response = client_for(doctor).get(url)

    assert response.status_code == 403
    assert response.data["code"] == "permission_denied"


def test_ef24_archived_document_cannot_be_linked_or_downloaded(
    doctor_client: APIClient, patient: Patient
) -> None:
    document = AttachmentFactory.create(patient=patient)
    url = _link(doctor_client, document.pk).data["url"]
    Document.objects.filter(pk=document.pk).update(status=DocumentStatus.ARCHIVED)

    download = doctor_client.get(url)
    link = _link(doctor_client, document.pk)

    assert download.status_code == 400
    assert download.data["code"] == "document_archived"
    assert link.status_code == 400
    assert link.data["code"] == "document_archived"


def test_ef24_unknown_document_returns_404(doctor_client: APIClient, doctor: User) -> None:
    missing = "00000000-0000-4000-8000-000000000000"
    token, _expires = links.make_token(missing, doctor.pk)

    assert _link(doctor_client, missing).status_code == 404
    assert doctor_client.get(f"/api/documents/{missing}/download?token={token}").status_code == 404

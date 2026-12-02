"""Clinic settings API (EF-45, EF-60 → EF-62, RG-26, RG-27, D-09).

Permissions for every endpoint and role are in common/tests/matrix_registry.py (T-24 block).
"""

import base64
from collections.abc import Callable
from datetime import date
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from settings_app.images import MAX_IMAGE_BYTES
from settings_app.models import (
    Act,
    AppointmentType,
    ClinicSettings,
    Closure,
    ClosureKind,
    DoctorProfile,
    OpeningHours,
)
from settings_app.tests.factories import (
    ActFactory,
    AppointmentTypeFactory,
    ClosureFactory,
    DoctorProfileFactory,
)

pytestmark = pytest.mark.django_db

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'


@pytest.fixture
def manager() -> User:
    return UserFactory.create(role=Role.RESPONSABLE, first_name="Nadia", last_name="Tazi")


@pytest.fixture
def client(manager: User) -> APIClient:
    api = APIClient()
    api.force_authenticate(manager)
    return api


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN, first_name="Karim", last_name="Benali")


def upload(content: bytes, name: str = "image.png") -> SimpleUploadedFile:
    return SimpleUploadedFile(name, content, content_type="image/png")


def week_payload(**overrides: dict[str, Any]) -> dict[str, Any]:
    """Weekdays 09:00 to 18:00, break 13:00 to 14:00, weekend closed; overrides per day."""
    days = []
    for row in OpeningHours.objects.order_by("weekday"):
        day: dict[str, Any] = {"weekday": row.weekday, "version": row.version, "is_open": False}
        if row.weekday < 5:
            day.update(
                is_open=True, start="09:00", end="18:00", break_start="13:00", break_end="14:00"
            )
        day.update(overrides.get(str(row.weekday), {}))
        days.append(day)
    return {"days": days}


# --- Clinic header (EF-62) -------------------------------------------------------------------


def test_ef62_clinic_settings_single_row_preloaded(client: APIClient) -> None:
    response = client.get("/api/settings/clinic")
    assert response.status_code == 200
    assert response.json()["name"] == "Cabinet médical"
    assert response.json()["logo"] is None
    assert ClinicSettings.objects.count() == 1
    with pytest.raises(IntegrityError), transaction.atomic():
        ClinicSettings.objects.create(name="Deuxième cabinet")


def test_ef62_update_clinic_header_with_logo(client: APIClient, manager: User) -> None:
    response = client.patch(
        "/api/settings/clinic",
        {
            "name": "  Cabinet Al Amal ",
            "address": "12 rue Ibn Sina, Rabat",
            "phone": "05 37 12 34 56",
            "document_mentions": "Sur rendez-vous",
            "logo": upload(PNG),
            "version": 1,
        },
        format="multipart",
    )
    assert response.status_code == 200, response.content
    body = response.json()
    assert body["name"] == "Cabinet Al Amal"
    assert body["phone"] == "0537123456"
    assert body["logo"] == "data:image/png;base64," + base64.b64encode(PNG).decode()
    assert body["version"] == 2
    clinic = ClinicSettings.objects.get()
    assert clinic.updated_by == manager
    assert clinic.logo is not None and bytes(clinic.logo) == PNG


def test_ef62_remove_logo(client: APIClient) -> None:
    client.patch(
        "/api/settings/clinic",
        {"name": "Cabinet", "logo": upload(JPEG), "version": 1},
        format="multipart",
    )
    response = client.patch(
        "/api/settings/clinic",
        {"name": "Cabinet", "remove_logo": True, "version": 2},
        format="multipart",
    )
    assert response.status_code == 200
    assert response.json()["logo"] is None


@pytest.mark.parametrize(
    ("content", "code"),
    [(SVG, "invalid_image"), (b"GIF89a" + b"\x00" * 10, "invalid_image"), (b"", "empty_file")],
)
def test_ef62_logo_png_jpeg_only(client: APIClient, content: bytes, code: str) -> None:
    response = client.patch(
        "/api/settings/clinic",
        {"name": "Cabinet", "logo": upload(content, "logo.png"), "version": 1},
        format="multipart",
    )
    assert response.status_code == 400
    assert response.json()["code"] == "validation_error"
    assert list(response.json()["fields"]) == ["logo"]
    assert ClinicSettings.objects.get().logo is None


def test_ef62_logo_size_limit_1_mb(client: APIClient) -> None:
    too_big = PNG + b"\x00" * MAX_IMAGE_BYTES
    response = client.patch(
        "/api/settings/clinic",
        {"name": "Cabinet", "logo": upload(too_big), "version": 1},
        format="multipart",
    )
    assert response.status_code == 400
    assert "1 Mo" in response.json()["fields"]["logo"][0]


def test_ef62_clinic_validation_errors(client: APIClient) -> None:
    response = client.patch(
        "/api/settings/clinic", {"name": "", "phone": "12345", "version": 1}, format="multipart"
    )
    assert response.status_code == 400
    assert set(response.json()["fields"]) == {"name", "phone"}


def test_rg26_clinic_requires_version(client: APIClient) -> None:
    response = client.patch("/api/settings/clinic", {"name": "Cabinet"}, format="multipart")
    assert response.status_code == 400
    assert "version" in response.json()["fields"]


def test_t24_clinic_json_body_refused(client: APIClient) -> None:
    response = client.patch("/api/settings/clinic", {"name": "X", "version": 1}, format="json")
    assert response.status_code == 415
    assert response.json()["code"] == "unsupported_media_type"


# --- Opening hours (EF-60) -------------------------------------------------------------------


def test_ef60_seven_weekdays_preloaded_closed(client: APIClient) -> None:
    response = client.get("/api/settings/opening-hours")
    assert response.status_code == 200
    days = response.json()
    assert [day["weekday"] for day in days] == list(range(7))
    assert [day["weekday_label"] for day in days][:2] == ["Lundi", "Mardi"]
    assert all(day["is_open"] is False and day["start"] is None for day in days)


def test_ef60_save_week_with_breaks(client: APIClient) -> None:
    response = client.put(
        "/api/settings/opening-hours",
        week_payload(**{"5": {"is_open": True, "start": "09:00", "end": "13:00"}}),
        format="json",
    )
    assert response.status_code == 200, response.content
    days = response.json()
    assert days[0]["start"] == "09:00:00"
    assert days[0]["break_start"] == "13:00:00"
    assert days[5]["is_open"] is True and days[5]["break_start"] is None
    assert days[6]["is_open"] is False
    assert all(day["version"] == 2 for day in days)


def test_ef60_closing_a_day_clears_its_hours(client: APIClient) -> None:
    client.put("/api/settings/opening-hours", week_payload(), format="json")
    payload = week_payload(**{"0": {"is_open": False}})
    response = client.put("/api/settings/opening-hours", payload, format="json")
    assert response.status_code == 200
    monday = OpeningHours.objects.get(weekday=0)
    assert monday.start is None and monday.break_start is None


@pytest.mark.parametrize(
    ("day", "field"),
    [
        ({"end": "09:00"}, "end"),  # end == start
        ({"end": "08:00"}, "end"),  # end before start
        ({"start": None}, "start"),
        ({"break_end": "13:00"}, "break_end"),  # break end == break start
        ({"break_start": "08:00"}, "break_start"),  # break before opening
        ({"break_end": "19:00"}, "break_start"),  # break after closing
        ({"break_end": None}, "break_end"),  # only one bound of the break
    ],
)
def test_ef60_invalid_hours_rejected(client: APIClient, day: dict[str, Any], field: str) -> None:
    response = client.put("/api/settings/opening-hours", week_payload(**{"2": day}), format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == [f"days.2.{field}"]
    assert not OpeningHours.objects.filter(is_open=True).exists()  # all or nothing


def test_ef60_hours_end_equal_or_before_start_rejected_by_database() -> None:
    from datetime import time

    for end in (time(9), time(8)):
        with pytest.raises(IntegrityError), transaction.atomic():
            OpeningHours.objects.filter(weekday=0).update(is_open=True, start=time(9), end=end)


def test_ef60_break_outside_hours_rejected_by_database() -> None:
    from datetime import time

    with pytest.raises(IntegrityError), transaction.atomic():
        OpeningHours.objects.filter(weekday=0).update(
            is_open=True, start=time(9), end=time(12), break_start=time(12), break_end=time(13)
        )


def test_ef60_week_must_list_the_seven_days(client: APIClient) -> None:
    payload = week_payload()
    payload["days"] = payload["days"][:6]
    response = client.put("/api/settings/opening-hours", payload, format="json")
    assert response.status_code == 400
    assert response.json()["code"] == "week_incomplete"


# --- Closures (EF-60, RG-27) -----------------------------------------------------------------


def test_ef60_holidays_preloaded_2026_2027(client: APIClient) -> None:
    holidays = Closure.objects.filter(kind=ClosureKind.HOLIDAY, doctor__isnull=True)
    for year in (2026, 2027):
        assert holidays.filter(start_date__year=year).count() == 15
    for day, reason in [
        (date(2026, 1, 14), "Nouvel An amazigh"),
        (date(2026, 3, 21), "Aïd Al Fitr"),
        (date(2026, 5, 28), "Aïd Al Adha"),
        (date(2026, 6, 17), "1er Moharram"),
        (date(2026, 8, 26), "Aïd Al Mawlid"),
        (date(2026, 10, 31), "Aïd Al Wahda"),
        (date(2027, 11, 18), "Fête de l’Indépendance"),
    ]:
        match = holidays.get(start_date__lte=day, end_date__gte=day)
        assert match.reason.startswith(reason)
    assert holidays.get(start_date=date(2027, 5, 17)).reason.endswith("(date prévisionnelle)")
    response = client.get("/api/settings/closures", {"kind": "holiday", "year": "2026"})
    assert response.json()["count"] == 15


def test_ef60_create_leave_for_a_doctor(client: APIClient, doctor: User) -> None:
    response = client.post(
        "/api/settings/closures",
        {
            "kind": "leave",
            "start_date": "2027-07-01",
            "end_date": "2027-07-15",
            "reason": "Congé annuel",
            "doctor": str(doctor.id),
        },
        format="json",
    )
    assert response.status_code == 201, response.content
    assert response.json()["doctor_name"] == "Karim Benali"
    assert response.json()["is_active"] is True


def test_ef60_leave_requires_doctor(client: APIClient) -> None:
    payload = {
        "kind": "leave",
        "start_date": "2027-07-01",
        "end_date": "2027-07-02",
        "reason": "Congé",
    }
    response = client.post("/api/settings/closures", payload, format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["doctor"]
    with pytest.raises(IntegrityError), transaction.atomic():
        ClosureFactory.create(kind=ClosureKind.LEAVE, doctor=None)


def test_ef60_closure_doctor_must_be_a_doctor(client: APIClient, manager: User) -> None:
    payload = {
        "kind": "closure",
        "start_date": "2027-07-01",
        "end_date": "2027-07-01",
        "reason": "Formation",
        "doctor": str(manager.id),
    }
    response = client.post("/api/settings/closures", payload, format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["doctor"]


def test_ef60_closure_end_before_start_rejected(client: APIClient) -> None:
    closure = ClosureFactory.create()
    response = client.patch(
        f"/api/settings/closures/{closure.id}",
        {"end_date": "2027-01-31", "version": 1},
        format="json",
    )
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["end_date"]
    with pytest.raises(IntegrityError), transaction.atomic():
        ClosureFactory.create(start_date=date(2027, 2, 2), end_date=date(2027, 2, 1))


def test_rg27_closure_is_cancelled_not_deleted(client: APIClient) -> None:
    closure = ClosureFactory.create()
    assert client.delete(f"/api/settings/closures/{closure.id}").status_code == 403
    response = client.post(
        f"/api/settings/closures/{closure.id}/cancel", {"version": 1}, format="json"
    )
    assert response.status_code == 200
    assert response.json()["is_active"] is False
    listed = client.get("/api/settings/closures", {"status": "cancelled"}).json()
    assert [row["id"] for row in listed["results"]] == [str(closure.id)]


def test_rg27_cancelled_closure_cannot_be_edited(client: APIClient) -> None:
    closure = ClosureFactory.create(is_active=False)
    response = client.patch(
        f"/api/settings/closures/{closure.id}", {"reason": "X", "version": 1}, format="json"
    )
    assert response.status_code == 400
    assert response.json()["code"] == "closure_cancelled"
    closure.refresh_from_db()
    assert closure.reason == "Travaux"


def test_ef60_closure_filters(client: APIClient, doctor: User) -> None:
    leave = ClosureFactory.create(kind=ClosureKind.LEAVE, doctor=doctor, reason="Congé été")

    def ids(params: dict[str, str]) -> list[str]:
        rows = client.get("/api/settings/closures", params).json()["results"]
        return [row["id"] for row in rows]

    assert ids({"doctor": str(doctor.id)}) == [str(leave.id)]
    assert ids({"search": "conge ete"}) == [str(leave.id)]
    assert str(leave.id) in ids({"upcoming": "true"})
    assert str(leave.id) not in ids({"upcoming": "false"})


# --- Appointment types (EF-61) ---------------------------------------------------------------


def test_ef61_default_durations(client: APIClient) -> None:
    rows = client.get("/api/settings/appointment-types").json()["results"]
    durations = {row["label"]: row["default_duration"] for row in rows}
    assert durations == {"Première visite": 30, "Consultation": 20, "Contrôle": 15}


def test_ef61_durations_are_modifiable(client: APIClient) -> None:
    control = AppointmentType.objects.get(label="Contrôle")
    response = client.patch(
        f"/api/settings/appointment-types/{control.id}",
        {"default_duration": 10, "version": control.version},
        format="json",
    )
    assert response.status_code == 200
    assert response.json()["default_duration"] == 10


@pytest.mark.parametrize("duration", [0, 4, 125, 17])
def test_ef61_duration_bounds_5_120(client: APIClient, duration: int) -> None:
    payload = {"label": "Bilan", "default_duration": duration, "color": "teal"}
    response = client.post("/api/settings/appointment-types", payload, format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["default_duration"]


def test_ef61_type_with_default_act_and_unique_label(client: APIClient) -> None:
    act = ActFactory.create(code="C1", label="Consultation simple")
    payload = {"label": "Bilan", "default_duration": 45, "color": "coral", "default_act": act.id}
    response = client.post("/api/settings/appointment-types", payload, format="json")
    assert response.status_code == 201
    assert response.json()["default_act_label"] == "C1 — Consultation simple"
    again = client.post("/api/settings/appointment-types", payload, format="json")
    assert again.status_code == 400
    assert list(again.json()["fields"]) == ["label"]


def test_ef61_inactive_act_refused_as_default(client: APIClient) -> None:
    act = ActFactory.create(is_active=False)
    payload = {"label": "Bilan", "default_duration": 45, "color": "teal", "default_act": act.id}
    response = client.post("/api/settings/appointment-types", payload, format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["default_act"]


def test_ef61_type_is_deactivated_never_deleted(client: APIClient) -> None:
    appointment_type = AppointmentTypeFactory.create()
    path = f"/api/settings/appointment-types/{appointment_type.id}"
    assert client.delete(path).status_code == 403
    response = client.patch(path, {"is_active": False, "version": 1}, format="json")
    assert response.json()["is_active"] is False
    listed = client.get("/api/settings/appointment-types", {"status": "active"}).json()
    assert str(appointment_type.id) not in [row["id"] for row in listed["results"]]


# --- Acts (EF-45) ----------------------------------------------------------------------------


def test_ef45_create_act_code_upper_and_unique(client: APIClient) -> None:
    payload = {"code": " ecg ", "label": "Électrocardiogramme", "price": "150"}
    response = client.post("/api/settings/acts", payload, format="json")
    assert response.status_code == 201
    assert response.json()["code"] == "ECG"
    assert response.json()["price"] == "150.00"
    again = client.post("/api/settings/acts", {**payload, "code": "ECG"}, format="json")
    assert again.status_code == 400
    assert again.json()["fields"]["code"] == ["Ce code d’acte existe déjà."]


@pytest.mark.parametrize("price", ["-1", "abc", "12.345"])
def test_ef45_price_non_negative_two_decimals(client: APIClient, price: str) -> None:
    payload = {"code": "X1", "label": "Acte", "price": price}
    response = client.post("/api/settings/acts", payload, format="json")
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["price"]


def test_ef45_price_non_negative_in_database() -> None:
    with pytest.raises(IntegrityError), transaction.atomic():
        ActFactory.create(price=-1)


def test_ef45_unused_act_can_be_deleted(client: APIClient) -> None:
    act = ActFactory.create()
    response = client.delete(f"/api/settings/acts/{act.id}")
    assert response.status_code == 204
    assert not Act.objects.filter(id=act.id).exists()


def test_ef45_act_in_use_cannot_be_deleted(client: APIClient) -> None:
    act = ActFactory.create()
    AppointmentTypeFactory.create(default_act=act)
    response = client.delete(f"/api/settings/acts/{act.id}")
    assert response.status_code == 409
    assert response.json()["code"] == "act_in_use"
    assert "Désactivez" in response.json()["message"]
    assert Act.objects.filter(id=act.id).exists()


def test_ef45_used_act_is_deactivated_instead(client: APIClient) -> None:
    act = ActFactory.create()
    AppointmentTypeFactory.create(default_act=act)
    response = client.patch(
        f"/api/settings/acts/{act.id}", {"is_active": False, "version": 1}, format="json"
    )
    assert response.status_code == 200
    assert response.json()["is_active"] is False
    assert client.get("/api/settings/acts", {"status": "inactive"}).json()["count"] == 1
    assert client.get("/api/settings/acts", {"search": act.code}).json()["count"] == 1


# --- Doctor profiles (D-09, EF-62) -----------------------------------------------------------


def test_d09_doctors_list_only_doctors_with_profile_state(client: APIClient, doctor: User) -> None:
    UserFactory.create(role=Role.SECRETAIRE)
    rows = client.get("/api/settings/doctors").json()["results"]
    assert [row["id"] for row in rows] == [str(doctor.id)]
    assert rows[0] == {
        "id": str(doctor.id),
        "full_name": "Karim Benali",
        "email": doctor.email,
        "is_active": True,
        "inpe": "",
        "has_signature": False,
        "has_stamp": False,
        "version": None,
    }


def test_d09_doctors_search_by_name_or_email(client: APIClient, doctor: User) -> None:
    UserFactory.create(role=Role.MEDECIN, first_name="Leila", last_name="Chraibi")
    rows = client.get("/api/settings/doctors", {"search": "benali"}).json()["results"]
    assert [row["id"] for row in rows] == [str(doctor.id)]


def test_ef62_doctor_profile_upsert(client: APIClient, doctor: User) -> None:
    path = f"/api/settings/doctors/{doctor.id}"
    first = client.patch(
        path,
        {"inpe": " 123456789 ", "signature": upload(PNG), "stamp": upload(JPEG, "c.jpg")},
        format="multipart",
    )
    assert first.status_code == 200, first.content
    assert first.json()["inpe"] == "123456789"
    assert first.json()["signature"].startswith("data:image/png;base64,")
    assert first.json()["stamp"].startswith("data:image/jpeg;base64,")
    assert first.json()["version"] == 1
    second = client.patch(
        path, {"inpe": "987654321", "remove_stamp": True, "version": 1}, format="multipart"
    )
    assert second.status_code == 200
    assert second.json()["inpe"] == "987654321"
    assert second.json()["stamp"] is None and second.json()["has_signature"] is True
    assert DoctorProfile.objects.get(user=doctor).version == 2


def test_ef62_doctor_profile_requires_version_once_created(client: APIClient, doctor: User) -> None:
    DoctorProfileFactory.create(user=doctor)
    response = client.patch(f"/api/settings/doctors/{doctor.id}", {"inpe": "1"}, format="multipart")
    assert response.status_code == 400
    assert "version" in response.json()["fields"]


def test_ef62_doctor_signature_png_jpeg_only(client: APIClient, doctor: User) -> None:
    response = client.patch(
        f"/api/settings/doctors/{doctor.id}",
        {"inpe": "1", "signature": upload(SVG, "s.svg")},
        format="multipart",
    )
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["signature"]
    assert not DoctorProfile.objects.exists()


def test_ef62_inpe_required(client: APIClient, doctor: User) -> None:
    response = client.patch(
        f"/api/settings/doctors/{doctor.id}", {"inpe": "   "}, format="multipart"
    )
    assert response.status_code == 400
    assert list(response.json()["fields"]) == ["inpe"]


def test_d09_profile_only_for_doctors(client: APIClient) -> None:
    secretary = UserFactory.create(role=Role.SECRETAIRE)
    response = client.patch(
        f"/api/settings/doctors/{secretary.id}", {"inpe": "1"}, format="multipart"
    )
    assert response.status_code == 404


# --- Optimistic locking (RG-26) --------------------------------------------------------------


def _stale_clinic(client: APIClient) -> Any:
    ClinicSettings.objects.update(version=5)
    return client.patch("/api/settings/clinic", {"name": "X", "version": 1}, format="multipart")


def _stale_hours(client: APIClient) -> Any:
    payload = week_payload()
    OpeningHours.objects.filter(weekday=3).update(version=9)
    return client.put("/api/settings/opening-hours", payload, format="json")


def _stale_closure(client: APIClient) -> Any:
    closure = ClosureFactory.create(version=3)
    return client.patch(
        f"/api/settings/closures/{closure.id}", {"reason": "X", "version": 1}, format="json"
    )


def _stale_type(client: APIClient) -> Any:
    item = AppointmentTypeFactory.create(version=3)
    return client.patch(
        f"/api/settings/appointment-types/{item.id}", {"label": "X", "version": 1}, format="json"
    )


def _stale_act(client: APIClient) -> Any:
    act = ActFactory.create(version=3)
    return client.patch(f"/api/settings/acts/{act.id}", {"label": "X", "version": 1}, format="json")


def _stale_profile(client: APIClient) -> Any:
    doctor = UserFactory.create(role=Role.MEDECIN)
    DoctorProfileFactory.create(user=doctor, version=3)
    return client.patch(
        f"/api/settings/doctors/{doctor.id}", {"inpe": "1", "version": 1}, format="multipart"
    )


@pytest.mark.parametrize(
    "stale_write",
    [_stale_clinic, _stale_hours, _stale_closure, _stale_type, _stale_act, _stale_profile],
)
def test_rg26_stale_version_409(client: APIClient, stale_write: Callable[[APIClient], Any]) -> None:
    response = stale_write(client)
    assert response.status_code == 409
    assert response.json()["code"] == "stale_version"
    assert {"modified_by", "modified_at"} <= set(response.json())


def test_rg26_stale_week_changes_nothing(client: APIClient) -> None:
    _stale_hours(client)
    assert not OpeningHours.objects.filter(is_open=True).exists()

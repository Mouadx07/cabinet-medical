"""`risk` filter of the appointments endpoints (EF-74, D-68): the badge's level, thresholds and
scope, for the roles that see the forecast per appointment (D-65 (6))."""

from collections.abc import Callable
from datetime import date, timedelta
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import Role, User
from accounts.tests.factories import UserFactory
from patients.tests.factories import PatientFactory
from predictions import services
from scheduling.models import Appointment, AppointmentStatus
from scheduling.tests.factories import AppointmentFactory, at, open_clinic
from settings_app.models import AppointmentType

pytestmark = pytest.mark.django_db

S = AppointmentStatus
LIST = "/api/appointments"
CALENDAR = "/api/appointments/calendar"
RISKS = ("high", "medium", "low")
Client = Callable[[User], APIClient]


@pytest.fixture(autouse=True)
def _clinic() -> None:
    open_clinic()


@pytest.fixture
def secretary() -> User:
    return UserFactory.create(role=Role.SECRETAIRE)


@pytest.fixture
def doctor() -> User:
    return UserFactory.create(role=Role.MEDECIN)


def _today(offset: int = 0) -> date:
    return timezone.localdate() + timedelta(days=offset)


def _window(first: int = 0, last: int = 14) -> str:
    return f"start={_today(first).isoformat()}&end={_today(last).isoformat()}"


def _appointment(
    doctor: User, offset: int, hour: int = 10, status: str = S.SCHEDULED, **patient: Any
) -> Appointment:
    return AppointmentFactory.create(
        doctor=doctor,
        patient=PatientFactory.create(**patient),
        type=AppointmentType.objects.get(label="Consultation"),
        start=at(hour, day=_today(offset)),
        status=status,
    )


def _ids(client: APIClient, url: str) -> set[str]:
    response = client.get(url)
    assert response.status_code == 200, response.content
    body = response.json()
    return {row["id"] for row in (body if isinstance(body, list) else body["results"])}


def _agenda(doctor: User) -> None:
    """Six upcoming appointments whose probabilities differ (age, consent, hour, day)."""
    for offset in range(1, 4):
        young = _today() - timedelta(days=22 * 365)
        old = _today() - timedelta(days=70 * 365)
        _appointment(doctor, offset, hour=17, birth_date=young, reminder_consent=False)
        _appointment(
            doctor, offset, hour=9, status=S.CONFIRMED, birth_date=old, reminder_consent=True
        )


def test_ef74_risk_filter_returns_exactly_the_appointments_of_each_badge_level(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User, settings: Any
) -> None:
    _agenda(doctor)
    api = client_for(secretary)
    forecast = api.get(f"/api/predictions/noshow?{_window()}").json()["results"]
    # Thresholds between the forecasts of this agenda: every level has appointments.
    ranked = sorted(row["probability"] for row in forecast)
    settings.NOSHOW_THRESHOLD_MEDIUM = (ranked[1] + ranked[2]) / 2
    settings.NOSHOW_THRESHOLD_HIGH = (ranked[3] + ranked[4]) / 2
    badges = api.get(f"/api/predictions/noshow?{_window()}").json()["results"]

    for risk in RISKS:
        level = services.RISK_LEVELS[risk]
        expected = {row["appointment"] for row in badges if row["level"] == level}
        assert expected, level
        assert _ids(api, f"{CALENDAR}?{_window()}&risk={risk}") == expected
        assert _ids(api, f"{LIST}?risk={risk}") == expected


def test_ef74_risk_filter_only_upcoming_scheduled_or_confirmed(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User, settings: Any
) -> None:
    settings.NOSHOW_THRESHOLD_MEDIUM, settings.NOSHOW_THRESHOLD_HIGH = 0.0, 0.0  # all « élevé »
    kept = {
        str(_appointment(doctor, 0, hour=9).pk),  # today, whatever the time, as the badge
        str(_appointment(doctor, 1).pk),
        str(_appointment(doctor, 2, status=S.CONFIRMED).pk),
    }
    _appointment(doctor, 1, hour=14, status=S.CANCELLED)
    _appointment(doctor, -1)  # before today
    _appointment(doctor, -2, status=S.DONE)
    _appointment(doctor, -3, status=S.NO_SHOW)
    api = client_for(secretary)

    assert _ids(api, f"{LIST}?risk=high") == kept
    assert _ids(api, f"{CALENDAR}?{_window(-5, 10)}&risk=high") == kept
    assert _ids(api, f"{LIST}?risk=low") == set()
    assert len(_ids(api, LIST)) == 7  # without the filter nothing is hidden


def test_ef74_risk_filter_combines_with_doctor_and_status(
    published: dict[str, Any], client_for: Client, secretary: User, doctor: User, settings: Any
) -> None:
    settings.NOSHOW_THRESHOLD_MEDIUM, settings.NOSHOW_THRESHOLD_HIGH = 0.0, 0.0
    planned = _appointment(doctor, 1)
    confirmed = _appointment(doctor, 2, status=S.CONFIRMED)
    _appointment(UserFactory.create(role=Role.MEDECIN), 1, hour=11)
    api = client_for(secretary)

    mine = {str(planned.pk), str(confirmed.pk)}
    assert _ids(api, f"{CALENDAR}?{_window()}&doctor={doctor.pk}&risk=high") == mine
    assert _ids(api, f"{LIST}?doctor={doctor.pk}&risk=high") == mine
    assert _ids(api, f"{LIST}?doctor={doctor.pk}&status={S.CONFIRMED}&risk=high") == {
        str(confirmed.pk)
    }


@pytest.mark.parametrize("url", [LIST, f"{CALENDAR}?{{window}}"])
@pytest.mark.parametrize(
    ("role", "expected"),
    [
        (Role.MEDECIN, 200),
        (Role.SECRETAIRE, 200),
        (Role.RESPONSABLE, 403),  # sees the agenda, but the forecast only in aggregates
        (Role.ADMIN, 403),
    ],
)
def test_d65_risk_filter_permissions_per_role(
    url: str, role: str, expected: int, published: dict[str, Any], client_for: Client
) -> None:
    path = url.format(window=_window())
    api = client_for(UserFactory.create(role=role))

    response = api.get(path, {"risk": "high"}) if path == LIST else api.get(f"{path}&risk=high")

    assert response.status_code == expected
    if expected == 403:
        assert response.json()["code"] == "permission_denied"
    if role == Role.RESPONSABLE:  # the agenda itself stays readable (§3.2)
        assert api.get(path).status_code == 200


def test_enf06_risk_filter_requires_login(published: dict[str, Any]) -> None:
    assert APIClient().get(f"{LIST}?risk=high").status_code == 401


@pytest.mark.parametrize("path", [f"{LIST}?risk=urgent", f"{CALENDAR}?{{window}}&risk=urgent"])
def test_ef74_unknown_risk_returns_400_on_the_field(
    path: str, published: dict[str, Any], client_for: Client, secretary: User
) -> None:
    response = client_for(secretary).get(path.format(window=_window()))

    assert response.status_code == 400
    assert set(response.json()["fields"]) == {"risk"}


def test_ef74_risk_filter_without_model_is_refused_not_empty(
    client_for: Client, secretary: User, doctor: User
) -> None:
    _appointment(doctor, 1)
    api = client_for(secretary)

    for path in (f"{LIST}?risk=high", f"{CALENDAR}?{_window()}&risk=high"):
        response = api.get(path)
        assert response.status_code == 400
        assert response.json()["code"] == "forecast_unavailable"
        assert response.json()["message"] == services.UNAVAILABLE_MESSAGE


def test_d48_risk_filter_over_2000_rows_returns_400(
    published: dict[str, Any],
    client_for: Client,
    secretary: User,
    doctor: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(services, "MAX_ROWS", 1)
    _appointment(doctor, 1)
    _appointment(doctor, 2)

    response = client_for(secretary).get(f"{LIST}?risk=low")

    assert response.status_code == 400
    assert response.json()["code"] == "calendar_too_many_rows"

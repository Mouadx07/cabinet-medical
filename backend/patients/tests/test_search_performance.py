"""EF-14: search answers in less than 300 ms on 10 000 patients (slow test)."""

import time
from datetime import date, timedelta

import pytest
from django.db import connection
from rest_framework.test import APIClient

from accounts.models import Role
from accounts.tests.factories import UserFactory
from patients.models import Patient, Sex

pytestmark = [pytest.mark.django_db, pytest.mark.slow]

LAST_NAMES = ["Amrani", "Bénali", "El Fassi", "Haddad", "Idrissi", "Tazi", "Alaoui", "Chraïbi"]
FIRST_NAMES = ["Youssef", "Sarah", "Omar", "Nadia", "Lina", "Karim", "Fatima", "Mehdi"]


def test_ef14_search_under_300_ms_on_10k_patients() -> None:
    Patient.objects.bulk_create(
        [
            Patient(
                file_number=f"P-1999-{n:05d}",
                last_name=f"{LAST_NAMES[n % 8]}{n}",
                first_name=FIRST_NAMES[(n // 8) % 8],
                sex=Sex.MALE if n % 2 else Sex.FEMALE,
                birth_date=date(1950, 1, 1) + timedelta(days=n),
                phone=f"06{n:08d}",
            )
            for n in range(10_000)
        ],
        batch_size=2_000,
    )
    with connection.cursor() as cursor:
        cursor.execute("ANALYZE patients_patient")
    api = APIClient()
    api.force_authenticate(UserFactory.create(role=Role.SECRETAIRE))
    api.get("/api/patients", {"search": "warm-up"})

    timings = []
    for term in ["benali42", "chraibi", "0600004242", "P-1999-0424", "nadia el fassi"]:
        start = time.perf_counter()
        response = api.get("/api/patients", {"search": term})
        timings.append(time.perf_counter() - start)
        assert response.status_code == 200
        assert response.json()["count"] >= 1, term

    assert max(timings) < 0.3, timings

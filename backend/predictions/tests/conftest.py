from collections.abc import Callable
from datetime import date
from typing import Any

import pytest
from rest_framework.test import APIClient

from accounts.models import User
from predictions import services
from predictions.tests.rows import end_of, seed_rows

TODAY = date(2026, 12, 7)  # fixed SEED_TODAY (D-49)


@pytest.fixture(scope="session")
def seed_training() -> services.TrainingResult:
    """The forecast trained once on the demo agenda of TODAY (pure: no database)."""
    return services.train(seed_rows(TODAY), end_of(TODAY))


@pytest.fixture
def published(seed_training: services.TrainingResult) -> dict[str, Any]:
    """That model published to this test's (empty) models folder; its metadata."""
    services.publish(seed_training.bundle, seed_training.metadata)
    metadata = services._read_metadata(services.model_dir())
    assert metadata is not None
    return metadata


@pytest.fixture
def client_for() -> Callable[[User], APIClient]:
    def build(user: User) -> APIClient:
        api = APIClient()
        api.force_authenticate(user)
        return api

    return build

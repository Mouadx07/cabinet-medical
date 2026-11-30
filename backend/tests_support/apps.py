from django.apps import AppConfig


class TestsSupportConfig(AppConfig):
    """Test-only app (loaded by config.settings.test): dummy model and endpoints."""

    name = "tests_support"

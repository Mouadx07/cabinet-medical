from django.apps import AppConfig


class TestsSupportConfig(AppConfig):
    """Test-only app (loaded by config.settings.test): dummy models and endpoints."""

    name = "tests_support"

    def ready(self) -> None:
        # Test-only clinical field (RG-30). Never present in production: this app is only
        # installed by config.settings.test.
        from common.clinical import CLINICAL_FIELDS

        CLINICAL_FIELDS["tests_support.memo"] = ("diagnosis",)

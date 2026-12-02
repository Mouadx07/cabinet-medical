from django.apps import AppConfig


class CommonConfig(AppConfig):
    name = "common"
    verbose_name = "Commun"

    def ready(self) -> None:
        from common import schema_extensions  # noqa: F401 - registers the OpenAPI extension

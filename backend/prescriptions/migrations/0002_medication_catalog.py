"""Demonstration medication catalog (~50 generics, cahier Annexe B), needed by every
environment: the prescription screen and the allergy alert (RG-18) read it. Idempotent."""

from typing import Any

from django.db import migrations

from prescriptions.catalog import load_catalog


def load(apps: Any, schema_editor: Any) -> None:
    load_catalog(apps.get_model("prescriptions", "Medication"))


class Migration(migrations.Migration):
    dependencies = [("prescriptions", "0001_initial")]

    operations = [migrations.RunPython(load, migrations.RunPython.noop)]

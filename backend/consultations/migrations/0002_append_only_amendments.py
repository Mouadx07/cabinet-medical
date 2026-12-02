"""RG-16: an amendment is appended, never edited nor deleted — enforced by the database.

Reuses the row-level trigger function of the audit tables (audit migration 0002). TRUNCATE is
not blocked (test cleanup, D-33).
"""

from django.db import migrations

TABLE = "consultations_amendment"

forward = f"""
CREATE TRIGGER {TABLE}_append_only
BEFORE UPDATE OR DELETE ON {TABLE}
FOR EACH ROW EXECUTE FUNCTION medicab_reject_append_only_change();
"""
backward = f"DROP TRIGGER IF EXISTS {TABLE}_append_only ON {TABLE};"


class Migration(migrations.Migration):
    dependencies = [
        ("audit", "0002_append_only_triggers"),
        ("consultations", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(forward, backward),
    ]

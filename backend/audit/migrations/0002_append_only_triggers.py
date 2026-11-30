"""RG-28 / EF-58 / D-12 / D-33: the database refuses UPDATE and DELETE on append-only tables.

Row-level BEFORE UPDATE OR DELETE triggers. TRUNCATE is not blocked (test cleanup, D-33); the
production database role is not granted TRUNCATE on these tables (infra hardening).
"""

from django.db import migrations

TABLES = ("audit_auditevent", "audit_internalnote")

FUNCTION = """
CREATE OR REPLACE FUNCTION medicab_reject_append_only_change() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'append_only: % on % is not allowed (RG-28)', TG_OP, TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
"""

TRIGGER = """
CREATE TRIGGER {table}_append_only
BEFORE UPDATE OR DELETE ON {table}
FOR EACH ROW EXECUTE FUNCTION medicab_reject_append_only_change();
"""

forward = FUNCTION + "".join(TRIGGER.format(table=table) for table in TABLES)
backward = "".join(f"DROP TRIGGER IF EXISTS {table}_append_only ON {table};" for table in TABLES)
backward += "DROP FUNCTION IF EXISTS medicab_reject_append_only_change();"


class Migration(migrations.Migration):
    dependencies = [
        ("audit", "0001_initial"),
    ]

    operations = [
        migrations.RunSQL(forward, backward),
    ]

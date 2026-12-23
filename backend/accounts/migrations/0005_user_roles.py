"""D-69: one account, one or more roles. `role` (single value) becomes `roles` (array)."""

import django.contrib.postgres.fields
from django.db import migrations, models

ROLES = [
    ("MEDECIN", "Médecin"),
    ("SECRETAIRE", "Secrétaire"),
    ("RESPONSABLE", "Responsable du cabinet"),
    ("ADMIN", "Administrateur technique"),
]
ALLOWED_ROLE_SETS = [
    ["MEDECIN"],
    ["SECRETAIRE"],
    ["RESPONSABLE"],
    ["ADMIN"],
    ["MEDECIN", "RESPONSABLE"],
    ["SECRETAIRE", "RESPONSABLE"],
]


def role_to_roles(apps, schema_editor):
    User = apps.get_model("accounts", "User")
    for role, _label in ROLES:
        User.objects.filter(role=role).update(roles=[role])
    # Run the deferred foreign key checks now: PostgreSQL refuses to alter a table that still
    # has some pending.
    schema_editor.connection.check_constraints()


def roles_to_role(apps, schema_editor):
    """Going back keeps the first role only: a single column cannot hold two."""
    User = apps.get_model("accounts", "User")
    for roles in ALLOWED_ROLE_SETS:
        User.objects.filter(roles=roles).update(role=roles[0])
    schema_editor.connection.check_constraints()


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0004_user_preference"),
    ]

    operations = [
        migrations.AddField(
            model_name="user",
            name="roles",
            field=django.contrib.postgres.fields.ArrayField(
                base_field=models.CharField(choices=ROLES, max_length=11),
                null=True,
                size=None,
                verbose_name="rôles",
            ),
        ),
        # Nullable only between these steps, so that the reverse migration can add it back.
        migrations.AlterField(
            model_name="user",
            name="role",
            field=models.CharField(choices=ROLES, max_length=11, null=True, verbose_name="rôle"),
        ),
        migrations.RunPython(role_to_roles, roles_to_role),
        migrations.AlterField(
            model_name="user",
            name="roles",
            field=django.contrib.postgres.fields.ArrayField(
                base_field=models.CharField(choices=ROLES, max_length=11),
                size=None,
                verbose_name="rôles",
            ),
        ),
        migrations.RemoveConstraint(model_name="user", name="accounts_user_role_valid"),
        migrations.RemoveField(model_name="user", name="role"),
        migrations.AddConstraint(
            model_name="user",
            constraint=models.CheckConstraint(
                condition=models.Q(("roles__in", ALLOWED_ROLE_SETS)),
                name="accounts_user_roles_valid",
            ),
        ),
    ]

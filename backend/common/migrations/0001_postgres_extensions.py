"""PostgreSQL extensions needed by later migrations (D-31).

- btree_gist: exclusion constraints on appointments (RG-08, RG-11)
- unaccent, pg_trgm: accent-insensitive and fuzzy patient search

Created by a migration so that test databases get them too.
"""

from django.contrib.postgres.operations import (
    BtreeGistExtension,
    TrigramExtension,
    UnaccentExtension,
)
from django.db import migrations


class Migration(migrations.Migration):
    initial = True
    dependencies: list[tuple[str, str]] = []

    operations = [
        BtreeGistExtension(),
        UnaccentExtension(),
        TrigramExtension(),
    ]

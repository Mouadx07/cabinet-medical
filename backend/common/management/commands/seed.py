"""`manage.py seed` (T-25, Annexe B): load or refresh the deterministic demo data.

The demo password is read from the environment variable DEMO_PASSWORD (`.env`), never from the
code. The agenda is built around SEED_TODAY (AAAA-MM-JJ, default: today in Africa/Casablanca,
D-49). Running the command twice with the same SEED_TODAY gives the same data.

`--reset` (passed by `make seed`) first purges the leftover test accounts of the end-to-end
runs (`common.seed_purge`): deleted when nothing refers to them, else deactivated (RG-27,
RG-28: the audit log is never touched).
"""

import os
from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from common.seed import SeedError, demo_accounts, parse_seed_today, run_seed


class Command(BaseCommand):
    help = "Charge les données de démonstration déterministes (comptes, cabinet, patients, agenda)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--reset",
            action="store_true",
            help="Purge d’abord les comptes de test (…@e2e.medicab.test, t12.…).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            today = parse_seed_today(os.environ.get("SEED_TODAY"))
            report = run_seed(os.environ.get("DEMO_PASSWORD"), today, reset=options["reset"])
        except SeedError as error:
            raise CommandError(str(error)) from error
        for label, count in sorted(report.created.items()):
            self.stdout.write(f"Créés : {count} {label}")
        for label, count in sorted(report.updated.items()):
            self.stdout.write(f"Remis aux valeurs de démonstration : {count} {label}")
        for label, count in sorted(report.purged.items()):
            self.stdout.write(f"Purgés : {count} {label}")
        for item in report.skipped:
            self.stdout.write(f"Laissé tel quel : {item}")
        if not report.changed:
            self.stdout.write("Données de démonstration déjà à jour : rien n’a changé.")
        self.stdout.write("Comptes de démonstration (mot de passe : valeur de DEMO_PASSWORD) :")
        for email, role in demo_accounts():
            self.stdout.write(f"  {email}  ({role})")
        self.stdout.write(self.style.SUCCESS("Seed terminé."))

"""`manage.py purge_test_accounts [--email …]`: remove the throwaway accounts of an end-to-end
run (teardown of `e2e/conftest.py`), or all test accounts without `--email`.

Only test accounts are ever matched (`common.seed_purge.is_test_account`). An account nothing
refers to is deleted; any other one is deactivated (RG-27), the audit log is never touched
(RG-28).
"""

from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from common.seed_purge import purge_test_accounts


class Command(BaseCommand):
    help = "Supprime ou désactive les comptes de test (…@e2e.medicab.test, t12.…)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--email",
            action="append",
            dest="emails",
            help="Limite la purge à ce compte de test (option répétable).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        report = purge_test_accounts(options["emails"])
        self.stdout.write(f"Comptes de test supprimés : {len(report.deleted)}")
        self.stdout.write(f"Comptes de test désactivés : {len(report.deactivated)}")
        for email in report.kept:
            self.stdout.write(f"Laissé actif (dernier administrateur actif) : {email}")

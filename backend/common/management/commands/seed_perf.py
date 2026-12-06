"""`python manage.py seed_perf`, run by `make perf-up` (T-58): the performance dataset of
cahier §8.3 on top of the demo seed.

Run it on the perf database only (`make perf-up`, its own Postgres volume): 10 000 patients,
50 000 appointments and 30 000 consultations make the demo screens unreadable.
"""

import os
from typing import Any

from django.core.management.base import BaseCommand, CommandError, CommandParser

from common.seed import SeedError, parse_seed_today
from common.seed_perf import APPOINTMENTS, CONSULTATIONS, PATIENTS, run_seed_perf


class Command(BaseCommand):
    help = "Charge le jeu de performance (10 000 patients, 50 000 RDV, 30 000 consultations)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--patients", type=int, default=PATIENTS)
        parser.add_argument("--appointments", type=int, default=APPOINTMENTS)
        parser.add_argument("--consultations", type=int, default=CONSULTATIONS)

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            report = run_seed_perf(
                parse_seed_today(os.environ.get("SEED_TODAY")),
                patients=options["patients"],
                appointments=options["appointments"],
                consultations=options["consultations"],
            )
        except SeedError as error:
            raise CommandError(str(error)) from error
        for label, count in report.created.items():
            self.stdout.write(f"Créés : {count} {label}")
        if not any(report.created.values()):
            self.stdout.write("Jeu de performance déjà chargé : rien n’a changé.")
        self.stdout.write(self.style.SUCCESS("Seed de performance terminé."))

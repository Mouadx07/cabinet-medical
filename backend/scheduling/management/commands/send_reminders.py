"""`manage.py send_reminders` (`make reminders`): tomorrow's e-mail reminders now (EF-66).

Same service as the 18:00 beat job; useful for the demo (Mailpit). An appointment already
reminded for its current time is not reminded again.
"""

from typing import Any

from django.core.management.base import BaseCommand

from scheduling.services import send_tomorrow_reminders


class Command(BaseCommand):
    help = "Envoie maintenant les rappels e-mail des rendez-vous de demain (EF-66)."

    def handle(self, *args: Any, **options: Any) -> None:
        run = send_tomorrow_reminders()
        self.stdout.write(f"Rappels envoyés : {run.sent} · échecs : {run.failed}")

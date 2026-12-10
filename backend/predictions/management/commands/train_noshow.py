"""`python manage.py train_noshow` (`make train-noshow`): train the no-show forecast (EF-74)."""

from typing import Any

from django.core.management.base import BaseCommand, CommandError

from predictions import services


class Command(BaseCommand):
    help = (
        "Entraîne la prévision des absences (EF-74) sur les rendez-vous terminés ou absents ; "
        "publie le modèle seulement s’il bat la référence."
    )

    def handle(self, *args: Any, **options: Any) -> None:
        try:
            result = services.run_training()
        except services.TrainingError as error:
            raise CommandError(error.message) from error
        meta = result.metadata
        self.stdout.write(
            f"Modèle {meta['model_label']} (version {meta['version']}) : AUC test {meta['auc']}, "
            f"Brier {meta['brier']}, référence AUC {meta['baseline_auc']} — "
            f"n = {meta['n']}, absences = {meta['absences']}."
        )
        self.stdout.write(f"Rapport : {services.report_path()}")
        if result.published:
            self.stdout.write(self.style.SUCCESS("Modèle publié."))
        else:
            self.stdout.write(
                self.style.WARNING(
                    "Modèle rejeté : il ne bat pas la référence ; "
                    "le modèle précédent reste en place."
                )
            )

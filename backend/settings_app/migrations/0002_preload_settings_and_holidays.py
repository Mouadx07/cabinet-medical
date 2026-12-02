"""Preloaded clinic settings (EF-60, EF-61, §11).

- The single clinic-settings row.
- The 7 weekdays, all closed: the Responsable sets the real opening hours (the demo seed,
  T-25, sets demo hours). Nothing is invented here.
- The 3 default appointment types of EF-61: première visite 30 min, consultation 20 min,
  contrôle 15 min (modifiable).
- Moroccan public holidays 2026–2027 (EF-60 « jours fériés marocains de l’année
  préchargés »), as clinic-wide closures.

Sources, checked on 1 Dec 2026:
- Fixed holidays: décret n° 2-77-169 as amended; 14 January (Nouvel An amazigh) since 2024;
  31 October « Aïd Al Wahda » (Fête de l’Unité), communiqué du Cabinet royal of
  4 Nov 2025 (maroc.ma).
- 2026 religious holidays, as announced by the Ministère des Habous et des Affaires
  islamiques: Aïd Al Fitr Fri 20 March 2026 (+1 day), Aïd Al Adha Wed 27 May 2026 (+1 day),
  1er Moharram 1448 Wed 17 June 2026, Aïd Al Mawlid Tue 25 August 2026 (+1 day).
- 2027 religious holidays depend on the sighting of the crescent: astronomical estimates,
  marked « (date prévisionnelle) ». The Responsable corrects them once the ministry
  announces the date (Paramètres > Fermetures).
"""

from datetime import date

from django.db import migrations

ESTIMATED = " (date prévisionnelle)"

# (start, end, reason). Dates are inclusive.
FIXED = [
    ("01-01", "01-01", "Nouvel An"),
    ("01-11", "01-11", "Manifeste de l’Indépendance"),
    ("01-14", "01-14", "Nouvel An amazigh"),
    ("05-01", "05-01", "Fête du Travail"),
    ("07-30", "07-30", "Fête du Trône"),
    ("08-14", "08-14", "Allégeance d’Oued Ed-Dahab"),
    ("08-20", "08-20", "Révolution du Roi et du Peuple"),
    ("08-21", "08-21", "Fête de la Jeunesse"),
    ("10-31", "10-31", "Aïd Al Wahda (Fête de l’Unité)"),
    ("11-06", "11-06", "Marche Verte"),
    ("11-18", "11-18", "Fête de l’Indépendance"),
]

RELIGIOUS = {
    2026: [
        ("2026-03-20", "2026-03-21", "Aïd Al Fitr"),
        ("2026-05-27", "2026-05-28", "Aïd Al Adha"),
        ("2026-06-17", "2026-06-17", "1er Moharram (Nouvel An de l’Hégire)"),
        ("2026-08-25", "2026-08-26", "Aïd Al Mawlid"),
    ],
    2027: [
        ("2027-03-10", "2027-03-11", "Aïd Al Fitr" + ESTIMATED),
        ("2027-05-17", "2027-05-18", "Aïd Al Adha" + ESTIMATED),
        ("2027-06-06", "2027-06-06", "1er Moharram (Nouvel An de l’Hégire)" + ESTIMATED),
        ("2027-08-15", "2027-08-16", "Aïd Al Mawlid" + ESTIMATED),
    ],
}

APPOINTMENT_TYPES = [
    ("Première visite", 30, "indigo"),
    ("Consultation", 20, "teal"),
    ("Contrôle", 15, "green"),
]


def holidays() -> list[tuple[date, date, str]]:
    rows = []
    for year, religious in RELIGIOUS.items():
        for start, end, reason in FIXED:
            rows.append(
                (date.fromisoformat(f"{year}-{start}"), date.fromisoformat(f"{year}-{end}"), reason)
            )
        for start, end, reason in religious:
            rows.append((date.fromisoformat(start), date.fromisoformat(end), reason))
    return sorted(rows)


def preload(apps, schema_editor):  # type: ignore[no-untyped-def]
    ClinicSettings = apps.get_model("settings_app", "ClinicSettings")
    OpeningHours = apps.get_model("settings_app", "OpeningHours")
    AppointmentType = apps.get_model("settings_app", "AppointmentType")
    Closure = apps.get_model("settings_app", "Closure")

    if not ClinicSettings.objects.exists():
        ClinicSettings.objects.create(name="Cabinet médical")
    for weekday in range(7):
        OpeningHours.objects.get_or_create(weekday=weekday, defaults={"is_open": False})
    for label, duration, color in APPOINTMENT_TYPES:
        AppointmentType.objects.get_or_create(
            label=label, defaults={"default_duration": duration, "color": color}
        )
    for start, end, reason in holidays():
        Closure.objects.get_or_create(
            kind="holiday",
            start_date=start,
            end_date=end,
            doctor=None,
            defaults={"reason": reason},
        )


class Migration(migrations.Migration):
    dependencies = [("settings_app", "0001_initial")]

    operations = [migrations.RunPython(preload, migrations.RunPython.noop)]

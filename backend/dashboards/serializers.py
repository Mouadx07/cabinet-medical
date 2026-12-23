"""Launcher cards and systray notifications (D-04, D-42); command palette search (EF-69);
dashboards app (EF-52 → EF-56)."""

from datetime import date
from typing import Any

from rest_framework import serializers

from common.errors import BusinessRuleError
from dashboards import health, kpis, search_services
from dashboards.services import CARDS, NOTICES
from predictions.serializers import NoShowModelStatusSerializer

CARD_KEYS = [(key, key) for key in CARDS]
NOTICE_KEYS = [(notice.key, notice.key) for notice in NOTICES]
# Frontend app ids (cahier §9.3, D-03: 10 apps).
APP_IDS = [
    (app, app)
    for app in (
        "patients",
        "agenda",
        "waiting-room",
        "consultations",
        "prescriptions",
        "billing",
        "dashboards",
        "audit",
        "users",
        "settings",
    )
]


class HomeCardSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=CARD_KEYS)
    app = serializers.ChoiceField(choices=APP_IDS, help_text="Application ouverte par la carte")
    value = serializers.CharField(
        allow_null=True, help_text="Valeur affichée ; null tant que la donnée n’existe pas"
    )
    detail = serializers.CharField(allow_null=True, help_text="Ligne de détail sous la valeur")


class HomeSerializer(serializers.Serializer):
    cards = HomeCardSerializer(many=True, help_text="Les 3 cartes « Aujourd’hui » du rôle")


class NotificationSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=NOTICE_KEYS)
    app = serializers.ChoiceField(choices=APP_IDS)
    count = serializers.IntegerField(min_value=1)


class NotificationsSerializer(serializers.Serializer):
    items = NotificationSerializer(many=True)
    total = serializers.IntegerField(min_value=0)


# --- Dashboards app (EF-52 → EF-56, T-42) ------------------------------------------------------

PERIOD_KEYS = [(key.value, kpis.PERIOD_LABELS[key]) for key in kpis.PeriodKey]
DASHBOARD_KINDS = [
    ("secretary", "Tableau secrétaire"),
    ("doctor", "Tableau médecin"),
    ("manager", "Tableau responsable"),
]
KPI_UNITS = [(unit.value, unit.value) for unit in kpis.Unit]
SERVICE_KEYS = list(health.SERVICES.items())
SERVICE_STATUSES = [(status.value, status.value) for status in health.ServiceStatus]

# Custom periods stay within these dates (and never overflow a datetime once made aware).
MIN_DAY = date(2000, 1, 1)
MAX_DAY = date(2099, 12, 31)
INVALID_PERIOD = "invalid_period"
PERIOD_BOUNDS_REQUIRED = "Indiquez une date de début et une date de fin."
PERIOD_ORDER = "La date de fin doit suivre la date de début."
PERIOD_RANGE = "Choisissez une date entre le 01/01/2000 et le 31/12/2099."


class DashboardQuerySerializer(serializers.Serializer):
    period = serializers.ChoiceField(
        choices=PERIOD_KEYS,
        required=False,
        help_text=(
            "Période (EF-54). Par défaut : aujourd’hui (médecin), mois en cours (responsable). "
            "Le tableau secrétaire porte toujours sur aujourd’hui."
        ),
    )
    start = serializers.DateField(
        required=False, help_text="Début inclus, AAAA-MM-JJ (période « custom » seulement)"
    )
    end = serializers.DateField(
        required=False, help_text="Fin incluse, AAAA-MM-JJ (période « custom » seulement)"
    )
    doctor = serializers.UUIDField(
        required=False,
        help_text=(
            "Filtre par médecin (tableau responsable seulement ; ignoré sinon). Un identifiant "
            "qui n’est pas celui d’un médecin est refusé (400)."
        ),
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs.get("period") != kpis.PeriodKey.CUSTOM:
            attrs.pop("start", None)
            attrs.pop("end", None)
            return attrs
        missing = {name: [PERIOD_BOUNDS_REQUIRED] for name in ("start", "end") if name not in attrs}
        if missing:
            raise BusinessRuleError(INVALID_PERIOD, PERIOD_BOUNDS_REQUIRED, fields=missing)
        start, end = attrs["start"], attrs["end"]
        outside = {
            name: [PERIOD_RANGE]
            for name, day in (("start", start), ("end", end))
            if not MIN_DAY <= day <= MAX_DAY
        }
        if outside:
            raise BusinessRuleError(INVALID_PERIOD, PERIOD_RANGE, fields=outside)
        if end < start:
            raise BusinessRuleError(INVALID_PERIOD, PERIOD_ORDER, fields={"end": [PERIOD_ORDER]})
        return attrs


class ActivityQuerySerializer(DashboardQuerySerializer):
    dashboard = serializers.ChoiceField(
        choices=DASHBOARD_KINDS,
        required=False,
        help_text=(
            "Tableau demandé, pour un compte à plusieurs rôles (D-69). Par défaut : celui du "
            "premier rôle dans l’ordre Médecin, Secrétaire, Responsable. 403 si le compte n’a "
            "pas ce rôle."
        ),
    )


class DashboardPeriodSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=PERIOD_KEYS)
    label = serializers.CharField()  # type: ignore[assignment]
    start = serializers.DateField(help_text="Premier jour inclus (Africa/Casablanca)")
    end = serializers.DateField(help_text="Dernier jour inclus (Africa/Casablanca)")


class KpiSerializer(serializers.Serializer):
    key = serializers.CharField(help_text="Identifiant stable de l’indicateur")
    label = serializers.CharField()  # type: ignore[assignment]
    formula = serializers.CharField(help_text="Formule affichée au survol (EF-55)")
    unit = serializers.ChoiceField(choices=KPI_UNITS)
    value = serializers.CharField(
        allow_null=True,
        help_text=(
            "Valeur exacte : entier (count), montant MAD à 2 décimales (amount), pourcentage à "
            "1 décimale (percent), minutes à 1 décimale (minutes) ; null sans donnée"
        ),
    )
    numerator = serializers.IntegerField(allow_null=True, help_text="Numérateur d’un taux")
    denominator = serializers.IntegerField(allow_null=True, help_text="Dénominateur d’un taux")


class BreakdownItemSerializer(serializers.Serializer):
    key = serializers.CharField()
    label = serializers.CharField()  # type: ignore[assignment]
    count = serializers.IntegerField(min_value=0)


class BreakdownSerializer(serializers.Serializer):
    key = serializers.CharField()
    label = serializers.CharField()  # type: ignore[assignment]
    items = BreakdownItemSerializer(many=True)


class TrendPointSerializer(serializers.Serializer):
    month = serializers.CharField(help_text="Mois, AAAA-MM")
    appointments_planned = serializers.IntegerField(min_value=0)
    consultations_done = serializers.IntegerField(min_value=0)
    revenue = serializers.DecimalField(max_digits=12, decimal_places=2)
    collected = serializers.DecimalField(max_digits=12, decimal_places=2)


class DashboardDoctorSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()


class DashboardSerializer(serializers.Serializer):
    dashboard = serializers.ChoiceField(choices=DASHBOARD_KINDS)
    period = DashboardPeriodSerializer()
    doctor = DashboardDoctorSerializer(allow_null=True, help_text="Médecin filtré, ou null")
    kpis = KpiSerializer(many=True)
    breakdowns = BreakdownSerializer(many=True)
    trend = TrendPointSerializer(many=True, help_text="12 mois (tableau responsable), sinon vide")


class HealthServiceSerializer(serializers.Serializer):
    key = serializers.ChoiceField(choices=SERVICE_KEYS)
    label = serializers.CharField()  # type: ignore[assignment]
    status = serializers.ChoiceField(choices=SERVICE_STATUSES)


class MonitoringSerializer(serializers.Serializer):
    enabled = serializers.BooleanField(
        help_text=(
            "Supervision active (profil `monitoring` : Prometheus répond sur le réseau interne)"
        )
    )
    grafana_url = serializers.CharField(
        help_text="Adresse de Grafana, accessible uniquement depuis le serveur du cabinet"
    )


class SystemHealthSerializer(serializers.Serializer):
    services = HealthServiceSerializer(many=True)
    monitoring = MonitoringSerializer(help_text="Supervision Prometheus + Grafana (ENF-26, D-66)")
    version = serializers.CharField(help_text="Version déployée")
    last_backup_at = serializers.DateTimeField(
        allow_null=True, help_text="Date de la dernière sauvegarde ; null si aucune"
    )
    noshow_model = NoShowModelStatusSerializer(
        help_text="Prévision des absences (EF-74) : modèle publié, ou « Aucun modèle entraîné »"
    )
    checked_at = serializers.DateTimeField()


# --- Command palette (EF-69, T-54) ---------------------------------------------------------


class SearchQuerySerializer(serializers.Serializer):
    q = serializers.CharField(
        min_length=search_services.MIN_LENGTH,
        max_length=search_services.MAX_LENGTH,
        trim_whitespace=True,
        help_text="Texte recherché : nom, prénom, téléphone, CIN, n° de dossier ou de facture",
    )


class SearchPatientRefSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    file_number = serializers.CharField()
    first_name = serializers.CharField()
    last_name = serializers.CharField()


class SearchPatientSerializer(SearchPatientRefSerializer):
    birth_date = serializers.DateField()


class SearchAppointmentSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    start = serializers.DateTimeField()
    end = serializers.DateTimeField()
    status = serializers.CharField()
    status_label = serializers.CharField()
    doctor = serializers.UUIDField()
    doctor_name = serializers.CharField()
    patient = SearchPatientRefSerializer()


class SearchInvoiceSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    number = serializers.CharField(allow_null=True, help_text="null pour un brouillon (RG-22)")
    status = serializers.CharField()
    status_label = serializers.CharField()
    total = serializers.DecimalField(max_digits=10, decimal_places=2)
    patient = SearchPatientRefSerializer()


class SearchResultsSerializer(serializers.Serializer):
    """Each section is present only for the roles allowed to read it (cahier §3.2)."""

    patients = SearchPatientSerializer(
        many=True, required=False, help_text="Absent sans le droit patients.view"
    )
    appointments = SearchAppointmentSerializer(
        many=True, required=False, help_text="Absent sans le droit agenda.view"
    )
    invoices = SearchInvoiceSerializer(
        many=True, required=False, help_text="Absent sans le droit billing.view"
    )

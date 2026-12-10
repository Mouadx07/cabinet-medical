"""Query and response schemas of the no-show forecast (EF-74, D-65). Response serializers
document the shape for drf-spectacular; the services build the data."""

from rest_framework import serializers

from predictions import services


class NoShowQuerySerializer(serializers.Serializer):
    start = serializers.DateField(help_text="Premier jour (inclus)")
    end = serializers.DateField(help_text="Dernier jour (inclus), au plus 42 jours (D-48)")
    doctor = serializers.UUIDField(required=False)


class NoShowSummaryQuerySerializer(serializers.Serializer):
    period = serializers.IntegerField(
        min_value=1,
        max_value=services.MAX_PERIOD_DAYS,
        default=7,
        help_text="Nombre de jours à venir, aujourd’hui compris (1 à 42, 7 par défaut)",
    )
    doctor = serializers.UUIDField(required=False)


class NoShowModelSerializer(serializers.Serializer):
    version = serializers.CharField()
    trained_at = serializers.DateTimeField(help_text="Date de l’entraînement")
    auc = serializers.FloatField(help_text="AUC sur la fenêtre de test (4 dernières semaines)")
    baseline_auc = serializers.FloatField(
        help_text="AUC de la référence (taux d’absence passé lissé) sur la même fenêtre"
    )
    model_kind = serializers.ChoiceField(choices=list(services.MODEL_KINDS))


class NoShowFactorSerializer(serializers.Serializer):
    feature = serializers.ChoiceField(choices=list(services.FEATURES))
    # A declared field named like Field.label: DRF's metaclass moves it to `_declared_fields`.
    label = serializers.CharField(  # type: ignore[assignment]
        help_text="Facteur en français, sans contenu clinique"
    )


class NoShowForecastItemSerializer(serializers.Serializer):
    appointment = serializers.UUIDField()
    start = serializers.DateTimeField()
    probability = serializers.FloatField(min_value=0, max_value=1)
    level = serializers.ChoiceField(choices=list(services.LEVELS))
    factors = NoShowFactorSerializer(
        many=True,
        help_text="Au plus 3 facteurs qui augmentent le risque, du plus fort au moins fort",
    )


class _UnavailableFields(serializers.Serializer):
    available = serializers.BooleanField(
        help_text="false : aucun modèle publié (ou artefact illisible) — rien d’autre n’est rendu"
    )
    message = serializers.CharField(
        required=False, help_text="« Prévision indisponible : aucun modèle entraîné. »"
    )
    model = NoShowModelSerializer(required=False)


class NoShowForecastSerializer(_UnavailableFields):
    results = NoShowForecastItemSerializer(many=True, required=False)


class NoShowDaySerializer(serializers.Serializer):
    date = serializers.DateField()
    appointments = serializers.IntegerField(help_text="Rendez-vous Planifié ou Confirmé")
    expected_absences = serializers.FloatField(help_text="Somme des probabilités d’absence")


class NoShowWeekSerializer(serializers.Serializer):
    week_start = serializers.DateField(help_text="Lundi de la semaine")
    appointments = serializers.IntegerField()
    predicted = serializers.FloatField(help_text="Absences prévues (somme des probabilités)")
    actual = serializers.IntegerField(help_text="Absences constatées")


class NoShowSummarySerializer(_UnavailableFields):
    days = NoShowDaySerializer(many=True, required=False)
    test_weeks = NoShowWeekSerializer(
        many=True,
        required=False,
        help_text="Fenêtre de test (hors échantillon) : absences prévues et constatées par semaine",
    )


class NoShowModelStatusSerializer(serializers.Serializer):
    """System health (EF-56): the published model, or « Aucun modèle entraîné »."""

    available = serializers.BooleanField()
    message = serializers.CharField(required=False, help_text="« Aucun modèle entraîné »")
    version = serializers.CharField(required=False)
    trained_at = serializers.DateTimeField(required=False)
    auc = serializers.FloatField(required=False)
    baseline_auc = serializers.FloatField(required=False)
    model_kind = serializers.ChoiceField(choices=list(services.MODEL_KINDS), required=False)

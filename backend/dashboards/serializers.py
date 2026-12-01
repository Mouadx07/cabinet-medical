"""Launcher cards and systray notifications payloads (D-04, D-42)."""

from rest_framework import serializers

from dashboards.services import CARDS, NOTICES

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

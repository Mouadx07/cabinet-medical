"""Celery application (T-56, D-30): the daily appointment reminders (EF-66).

Run by the compose services `worker` (`celery -A config worker`) and `beat`
(`celery -A config beat`). Settings are the `CELERY_*` names of the Django settings;
tasks are found in each app's `tasks.py`.
"""

import os

from celery import Celery

os.environ.setdefault(
    "DJANGO_SETTINGS_MODULE", "config.settings.prod"
)  # like wsgi.py; compose sets it

app = Celery("medicab")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

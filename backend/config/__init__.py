"""Django project package. The Celery app is loaded with Django so `shared_task` binds to it."""

from .celery import app as celery_app

__all__ = ["celery_app"]

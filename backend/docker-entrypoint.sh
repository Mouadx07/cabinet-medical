#!/bin/sh
# Collect static files into the volume shared with nginx (Swagger UI assets, /api/static/),
# apply pending migrations, then hand over to the command (gunicorn, or runserver in dev).
set -eu

python manage.py collectstatic --noinput --verbosity 0
python manage.py migrate --noinput
exec "$@"

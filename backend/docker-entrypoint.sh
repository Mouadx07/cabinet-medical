#!/bin/sh
# Collect static files into the volume shared with nginx (Swagger UI assets, /api/static/),
# apply pending migrations, then hand over to the command (gunicorn, or runserver in dev).
set -eu

# ENF-26 (T-64): gunicorn workers write their Prometheus counters here (multiprocess mode, the
# scrape adds them up). A tmpfs (compose.yaml), emptied at start so no stale worker file is
# summed. Exported here, not in the compose environment shared with Celery: worker and beat
# bypass this script and keep plain in-process metrics.
export PROMETHEUS_MULTIPROC_DIR="${PROMETHEUS_MULTIPROC_DIR:-/tmp/prometheus-multiproc}"
mkdir -p "$PROMETHEUS_MULTIPROC_DIR"
find "$PROMETHEUS_MULTIPROC_DIR" -mindepth 1 -delete

python manage.py collectstatic --noinput --verbosity 0
python manage.py migrate --noinput
exec "$@"

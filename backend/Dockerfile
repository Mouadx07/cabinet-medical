# Django API image (T-05): gunicorn behind nginx, non-root; static files collected at start.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
# OS security fixes released after the base image was published (ENF-09, Trivy in CI), then
# Pango and a font for WeasyPrint (PDF documents, D-15 record export).
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
        libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY . .

# Static files are collected at start (docker-entrypoint.sh) into the `api-static` volume shared
# with nginx; the folder belongs to the app user so that the new volume inherits that owner. Same
# for /ml-models, the `ml-models` volume of the no-show forecast (EF-74, `train_noshow`).
RUN useradd --system --uid 10001 --home-dir /app medicab \
    && mkdir -p staticfiles /ml-models \
    && chown medicab staticfiles /ml-models \
    && chmod +x docker-entrypoint.sh

USER medicab
EXPOSE 8000

ENTRYPOINT ["./docker-entrypoint.sh"]
# gthread: 3 workers × 4 threads = 12 requests at once, so AI drafts (up to 2 min, T-34) never
# block the API. --timeout 150 > AI_SERVICE_READ_TIMEOUT (130 s); nginx waits 150 s too.
# Database: one connection per thread (CONN_MAX_AGE 60) → at most 12, far below the
# PostgreSQL default max_connections = 100 (README « Service IA »).
# --no-control-socket: gunicorn ≥ 27 otherwise opens a control socket in $HOME/.gunicorn, and the
# app user's home (/app) belongs to root → « Permission denied » in the log. The socket is unused.
CMD ["gunicorn", "config.wsgi:application", \
     "--bind", "0.0.0.0:8000", \
     "--workers", "3", \
     "--worker-class", "gthread", \
     "--threads", "4", \
     "--timeout", "150", \
     "--forwarded-allow-ips", "*", \
     "--no-control-socket", \
     "--access-logfile", "-"]

# Django API image (T-05): gunicorn behind nginx, non-root; static files collected at start.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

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
# with nginx; the folder belongs to the app user so that the new volume inherits that owner.
RUN useradd --system --uid 10001 --home-dir /app medicab \
    && mkdir -p staticfiles \
    && chown medicab staticfiles \
    && chmod +x docker-entrypoint.sh

USER medicab
EXPOSE 8000

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["gunicorn", "config.wsgi:application", \
     "--bind", "0.0.0.0:8000", \
     "--workers", "3", \
     "--forwarded-allow-ips", "*", \
     "--access-logfile", "-"]

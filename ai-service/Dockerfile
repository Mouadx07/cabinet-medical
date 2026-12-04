# AI service image (T-05, D-29): FastAPI on uvicorn, non-root, reachable only from Django.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# OS_PATCH_DATE: CI passes the build date so the cached upgrade layer (BuildKit `type=gha`)
# is rebuilt at least once a day and picks up fixes published since (ENF-09).
ARG OS_PATCH_DATE
# OS security fixes released after the base image was published (ENF-09, Trivy in CI).
RUN apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
COPY prompts ./prompts

RUN useradd --system --uid 10001 --home-dir /app medicab
USER medicab
EXPOSE 8001

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--no-server-header"]

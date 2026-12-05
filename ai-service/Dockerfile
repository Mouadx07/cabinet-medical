# AI service image (T-05, D-29): FastAPI on uvicorn, non-root, reachable only from Django.
# Dictation (T-51, D-59): faster-whisper on the CPU by default. `ENABLE_CUDA=1` (set by
# infra/compose/gpu.yml when the host has an NVIDIA GPU) adds the CUDA 12 / cuDNN 9 libraries.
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

COPY requirements.txt requirements-cuda.txt ./
RUN pip install -r requirements.txt

ARG ENABLE_CUDA=0
RUN if [ "$ENABLE_CUDA" = "1" ]; then pip install -r requirements-cuda.txt; fi
# Where the pip CUDA libraries land; harmless when they are absent (CPU image).
ENV LD_LIBRARY_PATH=/usr/local/lib/python3.12/site-packages/nvidia/cublas/lib:/usr/local/lib/python3.12/site-packages/nvidia/cudnn/lib

COPY app ./app
COPY prompts ./prompts

RUN useradd --system --uid 10001 --home-dir /app medicab \
    && mkdir -p /models/whisper \
    && chown -R medicab /models
# Whisper model volume (D-59): owned by the service user so the first start can download it.
ENV WHISPER_MODEL_DIR=/models/whisper \
    HF_HOME=/models/huggingface
USER medicab
EXPOSE 8001

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8001", "--no-server-header"]

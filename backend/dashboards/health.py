"""System health of the administrator's dashboard (EF-56, D-02, D-29, ENF-22).

Service module. Each dependency is probed on request, with short timeouts, and reported as
« up », « down » or « unknown » (Ollama is unknown while the AI service does not answer:
only the AI service can reach it, IA-01). The AI service and the mail server are probed in
parallel threads, waited for at most `PROBE_WAIT`, so the whole check stays under 3 s even
when both are down (IA-04). Nothing here raises: a failing probe is a « down » service.

Also reported: the published no-show model (EF-74, T-62: version, training date, AUC and
baseline AUC, or « Aucun modèle entraîné »), the deployed version (`APP_VERSION`) and the
date of the last backup: the newest `medicab-*.dump.gpg` written by `make backup` (T-49, on
demand, D-56) in `BACKUP_DIR`, mounted read-only in the backend container; null when none.
Its companion files (`.sha256`, `.counts.tsv`, the `.restore.md` report of `make restore`)
are never taken for a backup.
"""

import logging
import smtplib
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any, Final

import httpx
from django.conf import settings
from django.utils import timezone

from common.views import cache_ok, database_ok

logger = logging.getLogger("medicab.health")

PROBE_TIMEOUT: Final = 2.0  # seconds: mail server
# The AI service's own /health waits up to 2 s for Ollama (ai-service/app/config.py,
# MAX_DOWN_DETECTION_TIMEOUT) before answering « ollama: down »: this budget must exceed it,
# or a hung Ollama would read as « AI service down ». Still under 3 s (IA-04).
AI_PROBE_TIMEOUT: Final = 2.5
# How long the check waits for a probe thread before calling its service down.
PROBE_WAIT: Final = 2.8
AI_HEALTH_PATH: Final = "/health"


class ServiceStatus(StrEnum):
    UP = "up"
    DOWN = "down"
    UNKNOWN = "unknown"


# Display order and labels (mockup Lanceur-admin: « 6 / 6 »).
SERVICES: dict[str, str] = {
    "api": "API",
    "database": "Base de données",
    "cache": "Cache (Redis)",
    "ai": "Service IA",
    "ollama": "Ollama",
    "mail": "Serveur mail",
}


def _up(ok: bool) -> ServiceStatus:
    return ServiceStatus.UP if ok else ServiceStatus.DOWN


def probe_ai() -> tuple[ServiceStatus, ServiceStatus]:
    """(AI service, Ollama) from the AI service's public `/health` (always 200, D-29)."""
    try:
        response = httpx.get(
            f"{settings.AI_SERVICE_URL}{AI_HEALTH_PATH}", timeout=httpx.Timeout(AI_PROBE_TIMEOUT)
        )
        body = response.json() if response.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        logger.warning("Health check: AI service unreachable")
        return ServiceStatus.DOWN, ServiceStatus.UNKNOWN
    if not isinstance(body, dict) or body.get("status") != "ok":
        return ServiceStatus.DOWN, ServiceStatus.UNKNOWN
    return ServiceStatus.UP, _up(body.get("ollama") == "up")


def probe_mail() -> ServiceStatus:
    """An SMTP session (connect, NOOP, QUIT) with the configured server."""
    try:
        with smtplib.SMTP(settings.EMAIL_HOST, settings.EMAIL_PORT, timeout=PROBE_TIMEOUT) as smtp:
            code, _ = smtp.noop()
    except (OSError, smtplib.SMTPException):
        logger.warning("Health check: mail server unreachable")
        return ServiceStatus.DOWN
    return _up(code == 250)


# The probes that leave the process, run in threads. Tests replace them (backend/conftest.py).
NETWORK_PROBES: dict[str, Callable[[], Any]] = {"ai": probe_ai, "mail": probe_mail}


def _result(future: Any, default: Any) -> Any:
    try:
        return future.result(timeout=PROBE_WAIT)
    except FutureTimeout:
        return default
    except Exception:
        logger.warning("Health check: probe failed", exc_info=True)
        return default


def check_services() -> list[dict[str, str]]:
    """Every service of `SERVICES`, in order, with its status and label."""
    pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="health")
    try:
        ai_future = pool.submit(NETWORK_PROBES["ai"])
        mail_future = pool.submit(NETWORK_PROBES["mail"])
        statuses: dict[str, ServiceStatus] = {
            "api": ServiceStatus.UP,  # it is answering this request
            "database": _up(database_ok()),
            "cache": _up(cache_ok()),
        }
        statuses["ai"], statuses["ollama"] = _result(
            ai_future, (ServiceStatus.DOWN, ServiceStatus.UNKNOWN)
        )
        statuses["mail"] = _result(mail_future, ServiceStatus.DOWN)
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return [
        {"key": key, "label": label, "status": str(statuses[key])}
        for key, label in SERVICES.items()
    ]


BACKUP_GLOB: Final = "medicab-*.dump.gpg"  # scripts/backup.sh
RESTORE_REPORT_SUFFIX: Final = ".restore.md"  # scripts/restore.sh, next to the backup
RESTORE_SUCCESS: Final = "**RÉUSSIE**"


def last_backup() -> Path | None:
    """The newest backup file of `BACKUP_DIR` (by modification time); None when there is none."""
    try:
        backups = [path for path in Path(settings.BACKUP_DIR).glob(BACKUP_GLOB) if path.is_file()]
        return max(backups, key=lambda path: path.stat().st_mtime, default=None)
    except OSError:
        return None


def last_backup_at() -> datetime | None:
    """Modification time of the newest backup; None when there is none."""
    backup = last_backup()
    if backup is None:
        return None
    try:
        return datetime.fromtimestamp(backup.stat().st_mtime, tz=UTC)
    except OSError:
        return None


def restore_verified(backup: Path) -> bool | None:
    """Verdict of the `make restore` report of a backup (CA-08): True « RÉUSSIE », False
    « ÉCHEC », None when the backup was never checked."""
    report = backup.with_name(backup.name + RESTORE_REPORT_SUFFIX)
    try:
        return RESTORE_SUCCESS in report.read_text(encoding="utf-8")
    except OSError:
        return None


def noshow_model() -> dict[str, Any]:
    """The published no-show model (EF-74): version, date, AUC vs baseline; never raises."""
    from predictions import services as predictions  # predictions imports scheduling

    try:
        return predictions.model_status()
    except Exception:
        logger.warning("Health check: no-show model status failed", exc_info=True)
        return {"available": False, "message": predictions.NO_MODEL_LABEL}


def system_health() -> dict[str, Any]:
    return {
        "services": check_services(),
        "version": settings.APP_VERSION,
        "last_backup_at": last_backup_at(),
        "noshow_model": noshow_model(),
        "checked_at": timezone.now(),
    }

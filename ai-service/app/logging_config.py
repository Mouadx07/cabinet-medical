"""Structured JSON logs without content (ENF-23, IA-07).

One JSON object per line. Only the keys in ALLOWED_FIELDS are copied from a record's
`extra`; anything else is dropped, so notes, prompts or model output can never reach the
logs by accident. Exceptions are logged as their type name only (their message or
traceback could quote content).
"""

import json
import logging
import sys
from datetime import UTC, datetime
from typing import Any

ALLOWED_FIELDS = frozenset(
    {
        "request_id",
        "method",
        "path",
        "status",
        "duration_ms",
        "model",
        "model_version",
        "prompt_version",
        "prompt_tokens",
        "completion_tokens",
        "result",
        "attempts",
        "ollama",
        "error_type",
        "device",
        "compute_type",
        "audio_seconds",
    }
)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, Any] = {
            "ts": datetime.fromtimestamp(record.created, tz=UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            # The event name is a constant string chosen in code, never interpolated content.
            "event": record.msg if isinstance(record.msg, str) else type(record.msg).__name__,
        }
        for key in ALLOWED_FIELDS:
            if key in record.__dict__:
                entry[key] = record.__dict__[key]
        if record.exc_info and record.exc_info[0] is not None:
            entry["error_type"] = record.exc_info[0].__name__
        return json.dumps(entry, ensure_ascii=False, default=str)


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger("medicab_ai")
    root.handlers = [handler]
    root.setLevel(level.upper())
    root.propagate = True

"""IA-07 / ENF-23: JSON logs with metadata only, never clinical content."""

import json
import logging

import httpx
import pytest

from app.logging_config import ALLOWED_FIELDS, JsonFormatter, configure_logging
from app.ollama import OllamaClient, OllamaUnavailable
from tests.conftest import TAGS

SECRET = "SENTINEL-patient-note-douleur-thoracique"  # noqa: S105 - fictitious content marker
FORMATTER = JsonFormatter()


def _record(msg: object = "event", **extra: object) -> logging.LogRecord:
    record = logging.LogRecord("medicab_ai.test", logging.INFO, __file__, 1, msg, None, None)
    record.__dict__.update(extra)
    return record


def _lines(caplog) -> list[str]:
    return [FORMATTER.format(record) for record in caplog.records]


def test_ia07_json_formatter_outputs_valid_json_one_line():
    line = FORMATTER.format(_record("ollama_chat", model="ministral-3:3b", duration_ms=12))

    assert "\n" not in line
    entry = json.loads(line)
    assert entry["event"] == "ollama_chat"
    assert entry["level"] == "INFO"
    assert entry["logger"] == "medicab_ai.test"
    assert entry["model"] == "ministral-3:3b"
    assert entry["duration_ms"] == 12
    assert entry["ts"].endswith("+00:00")


def test_ia07_json_formatter_drops_non_whitelisted_fields():
    line = FORMATTER.format(
        _record("event", notes=SECRET, content=SECRET, messages=[SECRET], prompt_tokens=3)
    )

    entry = json.loads(line)
    assert SECRET not in line
    assert set(entry) <= {"ts", "level", "logger", "event"} | ALLOWED_FIELDS
    assert entry["prompt_tokens"] == 3


def test_ia07_json_formatter_never_interpolates_args_or_exception_text():
    record = _record("event %s")
    record.args = (SECRET,)
    try:
        raise ValueError(SECRET)
    except ValueError:
        import sys

        record.exc_info = sys.exc_info()

    line = FORMATTER.format(record)

    assert SECRET not in line
    assert json.loads(line)["error_type"] == "ValueError"


def test_ia07_json_formatter_non_string_message_logs_type_only():
    line = FORMATTER.format(_record({"notes": SECRET}))

    assert SECRET not in line
    assert json.loads(line)["event"] == "dict"


def test_enf23_configure_logging_emits_json_on_stdout(capsys):
    configure_logging("info")
    logging.getLogger("medicab_ai.test").info("started", extra={"notes": SECRET})

    out = capsys.readouterr().out.strip().splitlines()[-1]
    assert json.loads(out)["event"] == "started"
    assert SECRET not in out


@pytest.mark.anyio
async def test_ia07_chat_logs_metadata_never_content(settings, ollama_mock, caplog):
    caplog.set_level(logging.INFO, logger="medicab_ai")
    body = {
        "model": "ministral-3:3b",
        "message": {"content": f'{{"subjectif": "{SECRET}"}}'},
        "prompt_eval_count": 5,
        "eval_count": 6,
    }
    ollama_mock.post("/api/chat").respond(200, json=body)
    ollama_mock.get("/api/tags").respond(200, json=TAGS)
    client = OllamaClient(settings)
    try:
        await client.chat([{"role": "user", "content": SECRET}], prompt_version="soap_v1")
    finally:
        await client.aclose()

    lines = _lines(caplog)
    assert all(SECRET not in line for line in lines)
    calls = [json.loads(line) for line in lines if json.loads(line)["event"] == "ollama_chat"]
    assert len(calls) == 1
    assert calls[0] | {"ts": None} == {
        "ts": None,
        "level": "INFO",
        "logger": "medicab_ai.ollama",
        "event": "ollama_chat",
        "model": "ministral-3:3b",
        "model_version": "845dbda0ea48",
        "prompt_version": "soap_v1",
        "duration_ms": calls[0]["duration_ms"],
        "prompt_tokens": 5,
        "completion_tokens": 6,
        "result": "ok",
    }


@pytest.mark.anyio
async def test_ia07_failed_chat_logs_result_without_content(settings, ollama_mock, caplog):
    caplog.set_level(logging.INFO, logger="medicab_ai")
    ollama_mock.post("/api/chat").mock(side_effect=httpx.ConnectError(SECRET))
    client = OllamaClient(settings)
    try:
        with pytest.raises(OllamaUnavailable):
            await client.chat([{"role": "user", "content": SECRET}], prompt_version="soap_v1")
    finally:
        await client.aclose()

    lines = _lines(caplog)
    assert all(SECRET not in line for line in lines)
    entry = json.loads(lines[-1])
    assert entry["event"] == "ollama_chat"
    assert entry["result"] == "unavailable"
    assert entry["level"] == "WARNING"
    assert entry["prompt_version"] == "soap_v1"
    assert entry["duration_ms"] >= 0


def test_enf23_request_log_has_request_id_no_query_string_or_body(client, auth, caplog):
    caplog.set_level(logging.INFO, logger="medicab_ai")

    response = client.get(f"/v1/ping?notes={SECRET}", headers={**auth, "X-Request-ID": "req-123"})

    assert response.status_code == 200
    lines = _lines(caplog)
    assert all(SECRET not in line for line in lines)
    assert all(auth["X-Service-Token"] not in line for line in lines)
    entry = json.loads(lines[-1])
    assert entry["event"] == "request"
    assert entry["request_id"] == "req-123"
    assert entry["method"] == "GET"
    assert entry["path"] == "/v1/ping"
    assert entry["status"] == 200
    assert entry["duration_ms"] >= 0

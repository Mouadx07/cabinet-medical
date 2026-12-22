"""Prometheus metrics of the AI service (T-64): ENF-26, D-66, IA-06, IA-07, IA-10.

The metrics are process-wide: every test compares a sample before and after its request.
"""

import re

import httpx
import pytest

from app import metrics
from app.transcription import WhisperTranscriber
from tests.test_soap_draft import BODY, DRAFT, reply
from tests.test_transcription import (
    OCTET,
    FakeFactory,
    FakeModel,
    client_with,
    ready_settings,
    wav_bytes,
)

NOTES_WORD = "pneumopathie"  # a word of the test notes: must never appear in /metrics


def sample(name: str, **labels: str) -> float:
    value = metrics.REGISTRY.get_sample_value(name, labels)
    return value or 0.0


def http_labels(route: str, method: str = "POST", status_class: str = "2xx") -> dict[str, str]:
    return {
        "service": "ai-service",
        "method": method,
        "route": route,
        "status_class": status_class,
    }


@pytest.fixture
def chat(ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    return ollama_mock.post("/api/chat")


def test_enf26_request_increments_duration_and_count(client, auth, chat):
    chat.mock(return_value=reply(DRAFT))
    labels = http_labels("/v1/soap-draft")
    count = sample("medicab_http_requests_total", **labels)
    observed = sample("medicab_http_request_duration_seconds_count", **labels)

    response = client.post("/v1/soap-draft", json=BODY, headers=auth)

    assert response.status_code == 200
    assert sample("medicab_http_requests_total", **labels) == count + 1
    assert sample("medicab_http_request_duration_seconds_count", **labels) == observed + 1


def test_enf26_route_label_is_the_route_path(client, auth):
    labels = http_labels("/v1/ping", method="GET")
    count = sample("medicab_http_requests_total", **labels)

    client.get("/v1/ping", headers=auth)

    assert sample("medicab_http_requests_total", **labels) == count + 1


def test_enf26_unknown_url_is_labelled_unmatched(client):
    labels = http_labels("unmatched", method="GET", status_class="4xx")
    count = sample("medicab_http_requests_total", **labels)

    response = client.get("/v1/unknown-7f3a9c/42")

    assert response.status_code == 404
    assert sample("medicab_http_requests_total", **labels) == count + 1
    assert "7f3a9c" not in metrics.generate_latest().decode()


def test_enf26_metrics_and_health_are_not_recorded(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    ollama_mock.get("/api/ps").respond(200, json={"models": []})
    client.get("/metrics")
    client.get("/health")

    text = client.get("/metrics").text

    assert 'route="/metrics"' not in text
    assert 'route="/health"' not in text


def test_d66_metrics_reachable_without_token_while_v1_requires_it(client):
    response = client.get("/metrics")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert "medicab_http_requests_total" in response.text
    assert client.get("/v1/ping").status_code == 401


def test_ia06_generation_recorded_on_success(client, auth, chat):
    chat.mock(return_value=reply(DRAFT))
    before = sample(
        "medicab_ai_generation_duration_seconds_count", function="soap_draft", outcome="success"
    )

    assert client.post("/v1/soap-draft", json=BODY, headers=auth).status_code == 200

    after = sample(
        "medicab_ai_generation_duration_seconds_count", function="soap_draft", outcome="success"
    )
    assert after == before + 1


@pytest.mark.parametrize(
    ("failure", "outcome"),
    [
        (httpx.ConnectError("refused"), "unavailable"),
        (httpx.ReadTimeout("slow"), "timeout"),
    ],
)
def test_ia06_generation_recorded_on_failure(client, auth, chat, failure, outcome):
    chat.mock(side_effect=failure)
    name = "medicab_ai_generation_duration_seconds_count"
    before = sample(name, function="soap_draft", outcome=outcome)

    assert client.post("/v1/soap-draft", json=BODY, headers=auth).status_code in (503, 504)

    assert sample(name, function="soap_draft", outcome=outcome) == before + 1


def test_ia06_invalid_output_is_recorded_with_its_outcome(client, auth, chat):
    chat.mock(return_value=reply("pas du JSON"))
    name = "medicab_ai_generation_duration_seconds_count"
    before = sample(name, function="soap_draft", outcome="invalid_output")

    assert client.post("/v1/soap-draft", json=BODY, headers=auth).status_code == 502

    assert sample(name, function="soap_draft", outcome="invalid_output") == before + 1


def test_ia10_transcription_ratio_recorded_on_success(tmp_path, auth):
    settings = ready_settings(tmp_path)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(FakeModel(["Texte."])))
    ratios = sample("medicab_ai_transcription_ratio_count")
    generations = sample(
        "medicab_ai_generation_duration_seconds_count", function="transcription", outcome="success"
    )

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 200
    assert sample("medicab_ai_transcription_ratio_count") == ratios + 1
    assert sample("medicab_ai_transcription_ratio_sum") > 0
    assert (
        sample(
            "medicab_ai_generation_duration_seconds_count",
            function="transcription",
            outcome="success",
        )
        == generations + 1
    )


def test_ia10_transcription_ratio_recorded_on_model_failure(tmp_path, auth):
    settings = ready_settings(tmp_path)
    factory = FakeFactory(FakeModel([]), fail_on={"cpu"})
    transcriber = WhisperTranscriber(settings, model_factory=factory)
    ratios = sample("medicab_ai_transcription_ratio_count")
    name = "medicab_ai_generation_duration_seconds_count"
    failures = sample(name, function="transcription", outcome="unavailable")

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 503
    assert sample("medicab_ai_transcription_ratio_count") == ratios + 1
    assert sample(name, function="transcription", outcome="unavailable") == failures + 1


def test_ia10_invalid_audio_is_an_invalid_input_generation(tmp_path, auth):
    settings = ready_settings(tmp_path)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(FakeModel([])))
    name = "medicab_ai_generation_duration_seconds_count"
    before = sample(name, function="transcription", outcome="invalid_input")

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=b"garbage", headers={**OCTET, **auth})

    assert response.status_code == 422
    assert sample(name, function="transcription", outcome="invalid_input") == before + 1


def test_ia07_no_label_outside_the_allow_list(client, auth, chat):
    chat.mock(return_value=reply(DRAFT))
    client.post("/v1/soap-draft", json=BODY, headers=auth)
    client.get("/v1/unknown/123")

    text = client.get("/metrics").text

    families = set(re.findall(r"^# HELP (\S+)", text, re.MULTILINE))
    assert families == metrics.METRIC_NAMES
    for line in text.splitlines():
        if line.startswith("#") or "{" not in line:
            continue
        labels = dict(re.findall(r'(\w+)="([^"]*)"', line[line.index("{") : line.rindex("}")]))
        assert set(labels) <= metrics.LABEL_NAMES, line
        assert labels.get("function", "soap_draft") in metrics.FUNCTIONS, line
        assert labels.get("outcome", "success") in metrics.OUTCOMES, line
        # A route template of the app (other tests add their own routes) or `unmatched`.
        route = labels.get("route", "/v1/ping")
        assert route == "unmatched" or re.fullmatch(r"(/v\d+)?(/[a-z{}_-]+)+", route), line
    assert NOTES_WORD not in text
    assert "123" not in re.sub(r"[\d.e+-]+$", "", text, flags=re.MULTILINE)


def test_ia07_outcome_of_maps_every_code_to_the_fixed_enum():
    from app.errors import MESSAGES, ServiceError

    for code in MESSAGES:
        assert metrics.outcome_of(ServiceError(400, code)) in metrics.OUTCOMES
    assert metrics.outcome_of(None) == "success"
    assert metrics.outcome_of(RuntimeError("boom")) == "error"

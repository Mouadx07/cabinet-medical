"""Dictation (T-51, M-15, IA-F2, IA-10, D-59): device detection, endpoint, controlled errors.

No real Whisper model here: a fake model stands in; decoding uses the real PyAV decoder on
audio built in memory (WAV, WebM/Opus from Chrome, Ogg/Opus from Firefox).
"""

import asyncio
import builtins
import io
import logging
import math
import struct
import tempfile
import threading
import time
import wave
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import av
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.errors import ServiceError
from app.main import create_app
from app.prompts import load_prompt
from app.transcription import (
    COMPLETE_MARKER,
    SAMPLE_RATE,
    WhisperTranscriber,
    cuda_device_count,
    resolve_device,
)
from tests.conftest import TEST_TOKEN

OCTET = {"Content-Type": "application/octet-stream"}
DICTATED_TEXT = "Patient se plaint de céphalées depuis trois jours"


# Audio built in memory ------------------------------------------------------------------


def wav_bytes(seconds: float, rate: int = SAMPLE_RATE) -> bytes:
    frames = int(seconds * rate)
    tone = (int(8000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(frames))
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(b"".join(struct.pack("<h", s) for s in tone))
    return buffer.getvalue()


CODECS: dict[str, tuple[str, str, Any]] = {
    "webm": ("libopus", "s16", np.int16),
    "ogg": ("libopus", "s16", np.int16),
    "mp4": ("aac", "fltp", np.float32),
}


def recording_bytes(container: str, seconds: float = 1.0) -> bytes:
    """What MediaRecorder sends: WebM/Opus (Chrome, Edge), Ogg/Opus (Firefox), MP4/AAC (Safari)."""
    codec, sample_format, dtype = CODECS[container]
    rate = 48_000
    buffer = io.BytesIO()
    with av.open(buffer, mode="w", format=container) as out:
        stream = out.add_stream(codec, rate=rate)
        assert isinstance(stream, av.AudioStream)
        stream.layout = "mono"
        samples = np.zeros((1, int(rate * seconds)), dtype=dtype)
        frame = av.AudioFrame.from_ndarray(samples, format=sample_format, layout="mono")
        frame.sample_rate = rate
        for packet in stream.encode(frame):
            out.mux(packet)
        for packet in stream.encode(None):
            out.mux(packet)
    return buffer.getvalue()


# Fakes ------------------------------------------------------------------------------------


@dataclass
class FakeSegment:
    text: str


class FakeModel:
    def __init__(self, texts: list[str], delay: float = 0.0) -> None:
        self.texts = texts
        self.delay = delay
        self.calls: list[dict[str, Any]] = []

    def transcribe(self, audio: Any, **options: Any) -> tuple[list[FakeSegment], Any]:
        self.calls.append({"audio": audio, **options})
        if self.delay:
            time.sleep(self.delay)
        return [FakeSegment(t) for t in self.texts], None


class FakeFactory:
    def __init__(self, model: FakeModel, fail_on: set[str] | None = None) -> None:
        self.model = model
        self.fail_on = fail_on or set()
        self.calls: list[dict[str, Any]] = []

    def __call__(self, path: str, **kwargs: Any) -> FakeModel:
        self.calls.append({"path": path, **kwargs})
        if kwargs["device"] in self.fail_on:
            raise RuntimeError("CUDA driver not found")
        return self.model


def ready_settings(tmp_path: Path, **overrides: Any) -> Settings:
    model_dir = tmp_path / "models"
    (model_dir / "small").mkdir(parents=True)
    (model_dir / "small" / COMPLETE_MARKER).touch()
    values: dict[str, Any] = {
        "ai_service_token": TEST_TOKEN,
        "ai_device": "cpu",
        "whisper_model": "small",
        "whisper_model_dir": str(model_dir),
        "whisper_prefetch": False,
        **overrides,
    }
    return Settings(**values)


def client_with(settings: Settings, transcriber: WhisperTranscriber) -> TestClient:
    app = create_app(settings)
    app.state.transcriber = transcriber
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def model() -> FakeModel:
    return FakeModel([" Céphalées depuis trois jours. ", "", " Pas de fièvre."])


@pytest.fixture
def ready(tmp_path, model):
    settings = ready_settings(tmp_path)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model))
    with client_with(settings, transcriber) as client:
        yield client


# Device detection (user request: one `make up`, CUDA when present) ---------------------


def test_ia10_auto_device_uses_cuda_float16_when_gpu_present(tmp_path):
    settings = Settings(ai_service_token=TEST_TOKEN, ai_device="auto")

    transcriber = WhisperTranscriber(settings, gpu_count=lambda: 1)

    assert (transcriber.device, transcriber.compute_type) == ("cuda", "float16")


def test_ia10_auto_device_uses_cpu_int8_when_no_gpu():
    settings = Settings(ai_service_token=TEST_TOKEN, ai_device="auto")

    transcriber = WhisperTranscriber(settings, gpu_count=lambda: 0)

    assert (transcriber.device, transcriber.compute_type) == ("cpu", "int8")


def test_ia10_cuda_probe_failure_means_no_gpu(monkeypatch):
    import ctranslate2

    def broken() -> int:
        raise RuntimeError("libcuda.so.1: cannot open shared object file")

    monkeypatch.setattr(ctranslate2, "get_cuda_device_count", broken)

    assert cuda_device_count() == 0
    assert resolve_device("auto") == "cpu"


def test_ia10_cuda_probe_counts_visible_gpus(monkeypatch):
    import ctranslate2

    monkeypatch.setattr(ctranslate2, "get_cuda_device_count", lambda: 2)

    assert cuda_device_count() == 2
    assert resolve_device("auto") == "cuda"


@pytest.mark.parametrize(("setting", "expected"), [("cpu", "cpu"), ("cuda", "cuda")])
def test_ia10_explicit_device_is_honoured(setting, expected):
    def never() -> int:
        raise AssertionError("no probe for an explicit device")

    assert resolve_device(setting, never) == expected


def test_ia10_cuda_load_failure_falls_back_to_cpu(tmp_path, model):
    settings = ready_settings(tmp_path, ai_device="cuda")
    factory = FakeFactory(model, fail_on={"cuda"})
    transcriber = WhisperTranscriber(settings, model_factory=factory)

    with client_with(settings, transcriber) as client:
        response = client.post(
            "/v1/transcribe", content=wav_bytes(1), headers={**OCTET, "X-Service-Token": TEST_TOKEN}
        )

    assert response.status_code == 200
    assert response.json()["meta"]["device"] == "cpu"
    assert response.json()["meta"]["compute_type"] == "int8"
    assert [call["device"] for call in factory.calls] == ["cuda", "cpu"]
    assert client.app.state.transcriber.device == "cpu"  # type: ignore[attr-defined]


# Endpoint -------------------------------------------------------------------------------


def test_ia01_transcribe_requires_service_token(ready):
    response = ready.post("/v1/transcribe", content=wav_bytes(1), headers=OCTET)

    assert response.status_code == 401
    assert response.json()["code"] == "invalid_service_token"


def test_ia10_transcribe_returns_french_text(ready, auth, model):
    response = ready.post("/v1/transcribe", content=wav_bytes(2), headers={**OCTET, **auth})

    assert response.status_code == 200
    body = response.json()
    assert body["text"] == "Céphalées depuis trois jours. Pas de fièvre."
    assert body["meta"]["model"] == "faster-whisper-small"
    assert body["meta"]["device"] == "cpu"
    assert body["meta"]["compute_type"] == "int8"
    assert body["meta"]["audio_seconds"] == pytest.approx(2.0, abs=0.05)
    assert body["meta"]["duration_ms"] >= 0
    options = model.calls[0]
    assert options["language"] == "fr"
    assert options["vad_filter"] is True


def test_ia10_model_is_loaded_once_from_local_files(tmp_path, model):
    settings = ready_settings(tmp_path)
    factory = FakeFactory(model)
    transcriber = WhisperTranscriber(settings, model_factory=factory)
    headers = {**OCTET, "X-Service-Token": TEST_TOKEN}

    with client_with(settings, transcriber) as client:
        for _ in range(2):
            assert client.post("/v1/transcribe", content=wav_bytes(1), headers=headers).is_success

    assert len(factory.calls) == 1
    call = factory.calls[0]
    assert call["path"] == str(Path(settings.whisper_model_dir) / "small")
    assert call["local_files_only"] is True
    assert call["compute_type"] == "int8"
    # 4 threads by default: one per vCPU oversubscribes hyper-threaded hosts (12 threads: 8 x
    # slower in Docker on WSL2, measured 5 Dec 2026).
    assert call["cpu_threads"] == 4


@pytest.mark.parametrize("container", ["webm", "ogg", "mp4"])
def test_ia10_decodes_browser_opus_recordings(ready, auth, container):
    response = ready.post(
        "/v1/transcribe", content=recording_bytes(container), headers={**OCTET, **auth}
    )

    assert response.status_code == 200, response.json()
    assert response.json()["meta"]["audio_seconds"] == pytest.approx(1.0, abs=0.1)


def test_ia10_empty_body_is_audio_empty(ready, auth):
    response = ready.post("/v1/transcribe", content=b"", headers={**OCTET, **auth})

    assert response.status_code == 422
    assert response.json() == {
        "code": "audio_empty",
        "message": "L’enregistrement est vide. Dictez à nouveau.",
        "fields": {},
    }


def test_ia10_zero_sample_audio_is_audio_empty(ready, auth):
    response = ready.post("/v1/transcribe", content=wav_bytes(0), headers={**OCTET, **auth})

    assert response.status_code == 422
    assert response.json()["code"] == "audio_empty"


def test_ia10_garbage_body_is_audio_invalid(ready, auth, model):
    response = ready.post(
        "/v1/transcribe", content=b"not an audio file" * 10, headers={**OCTET, **auth}
    )

    assert response.status_code == 422
    assert response.json()["code"] == "audio_invalid"
    assert model.calls == []


def test_ia10_audio_over_60_seconds_plus_tolerance_is_refused(ready, auth, model):
    response = ready.post(
        "/v1/transcribe", content=wav_bytes(62.5, rate=8000), headers={**OCTET, **auth}
    )

    assert response.status_code == 422
    assert response.json()["code"] == "audio_too_long"
    assert model.calls == []


def test_ia10_full_minute_auto_stop_recording_is_accepted(ready, auth):
    # The browser stops on its 60th 1 s tick: the recording is always a little over 60 s.
    response = ready.post(
        "/v1/transcribe", content=wav_bytes(60.3, rate=8000), headers={**OCTET, **auth}
    )

    assert response.status_code == 200, response.json()
    assert response.json()["meta"]["audio_seconds"] == pytest.approx(60.3, abs=0.05)


def test_ia10_audio_just_past_the_tolerance_is_refused(ready, auth):
    response = ready.post(
        "/v1/transcribe", content=wav_bytes(62.1, rate=8000), headers={**OCTET, **auth}
    )

    assert response.status_code == 422
    assert response.json()["code"] == "audio_too_long"


def test_ia10_body_over_cap_is_audio_too_large(tmp_path, model, auth):
    settings = ready_settings(tmp_path, transcribe_max_bytes=1000)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model))

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=b"x" * 1001, headers={**OCTET, **auth})

    assert response.status_code == 413
    assert response.json()["code"] == "audio_too_large"


def test_ia10_streamed_body_without_length_is_capped(tmp_path, model, auth):
    settings = ready_settings(tmp_path, transcribe_max_bytes=1000)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model))

    def chunks() -> Iterator[bytes]:
        for _ in range(5):
            yield b"x" * 400

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=chunks(), headers={**OCTET, **auth})

    assert response.status_code == 413
    assert response.json()["code"] == "audio_too_large"
    assert model.calls == []


def test_ia10_wrong_content_type_is_refused(ready, auth):
    response = ready.post(
        "/v1/transcribe", files={"audio": ("a.wav", wav_bytes(1), "audio/wav")}, headers=auth
    )

    assert response.status_code == 415
    assert response.json()["code"] == "unsupported_media_type"


def test_ia04_model_not_downloaded_returns_ai_unavailable(client, auth):
    response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 503
    assert response.json() == {
        "code": "ai_unavailable",
        "message": "Assistant indisponible, vos notes sont conservées.",
        "fields": {},
    }


def test_ia04_model_load_failure_returns_ai_unavailable(tmp_path, model, auth):
    settings = ready_settings(tmp_path)
    factory = FakeFactory(model, fail_on={"cpu"})
    transcriber = WhisperTranscriber(settings, model_factory=factory)

    with client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 503
    assert response.json()["code"] == "ai_unavailable"


def test_ia04_slow_transcription_returns_ai_timeout(tmp_path, auth):
    settings = ready_settings(tmp_path, transcribe_timeout=0.2)
    slow = FakeModel(["trop lent"], delay=1.0)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(slow))

    with client_with(settings, transcriber) as client:
        started = time.perf_counter()
        response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})
        elapsed = time.perf_counter() - started

    assert response.status_code == 504
    assert response.json()["code"] == "ai_timeout"
    assert elapsed < 1.0


@pytest.mark.anyio
async def test_ia04_second_dictation_waits_for_the_first(tmp_path):
    settings = ready_settings(tmp_path)
    model = FakeModel(["texte"], delay=0.3)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model))
    audio = wav_bytes(1)

    started = time.perf_counter()
    first, second = await asyncio.gather(
        transcriber.transcribe(audio), transcriber.transcribe(audio)
    )
    elapsed = time.perf_counter() - started

    assert first.text == second.text == "texte"
    assert elapsed >= 0.6  # one after the other, never two models in parallel


@pytest.mark.anyio
async def test_ia04_waiting_dictation_times_out_within_its_deadline(tmp_path):
    # Deterministic (CI flake, 6 Dec 2026): the real decoder's first call imports faster-whisper
    # and PyAV, which ate the 0.1 s left to the first dictation. Decode in memory instead, and
    # leave a wide gap: the first ends at ~0.6 s < 1.0 s; the second would end at ~1.2 s.
    settings = ready_settings(tmp_path, transcribe_timeout=1.0)
    model = FakeModel(["texte"], delay=0.6)
    transcriber = WhisperTranscriber(
        settings,
        model_factory=FakeFactory(model),
        decoder=lambda _source: np.zeros(SAMPLE_RATE, dtype=np.float32),
    )
    audio = wav_bytes(1)

    results = await asyncio.gather(
        transcriber.transcribe(audio), transcriber.transcribe(audio), return_exceptions=True
    )

    assert results[0].text == "texte"  # type: ignore[union-attr]
    assert isinstance(results[1], ServiceError)
    assert results[1].code == "ai_timeout"


# Audio never stored (IA-10), logs without content (IA-07) -------------------------------


def test_ia10_audio_never_written_to_disk(ready, auth, monkeypatch):
    real_open = builtins.open
    writes: list[str] = []

    def guarded_open(file: Any, mode: str = "r", *args: Any, **kwargs: Any) -> Any:
        if any(flag in mode for flag in "wax+"):
            writes.append(str(file))
        return real_open(file, mode, *args, **kwargs)

    def no_temp(*_args: Any, **_kwargs: Any) -> Any:
        raise AssertionError("audio must stay in memory")

    monkeypatch.setattr(builtins, "open", guarded_open)
    monkeypatch.setattr(tempfile, "NamedTemporaryFile", no_temp)
    monkeypatch.setattr(tempfile, "SpooledTemporaryFile", no_temp)
    monkeypatch.setattr(tempfile, "TemporaryFile", no_temp)
    monkeypatch.setattr(tempfile, "mkstemp", no_temp)

    response = ready.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 200
    assert writes == []


def test_ia07_transcription_logs_never_contain_text(tmp_path, auth, capsys, caplog):
    settings = ready_settings(tmp_path)
    model = FakeModel([DICTATED_TEXT])
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model))

    with caplog.at_level(logging.INFO), client_with(settings, transcriber) as client:
        response = client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.json()["text"] == DICTATED_TEXT
    logged = capsys.readouterr().out
    assert '"event": "whisper_transcribe"' in logged
    assert '"audio_seconds": 1.0' in logged
    assert "céphalées" not in logged.lower()
    assert all("céphalées" not in r.getMessage().lower() for r in caplog.records)


def test_ia07_transcription_logs_carry_the_prompt_version(tmp_path, auth, capsys):
    settings = ready_settings(tmp_path)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(FakeModel(["Texte"])))

    with client_with(settings, transcriber) as client:
        client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    logged = capsys.readouterr().out
    assert '"prompt_version": "dictation_v1"' in logged
    assert "amlodipine" not in logged  # the prompt text itself is never logged


# Accuracy options (D-62) ----------------------------------------------------------------


def test_d62_transcription_is_primed_with_the_french_medical_prompt(ready, auth, model):
    response = ready.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert response.status_code == 200
    options = model.calls[0]
    assert options["initial_prompt"] == load_prompt("dictation_v1", extension="txt")
    assert options["condition_on_previous_text"] is False
    assert options["vad_filter"] is True
    assert options["beam_size"] == 5


def test_d62_empty_prompt_sends_no_initial_prompt(tmp_path, auth, model):
    settings = ready_settings(tmp_path)
    transcriber = WhisperTranscriber(settings, model_factory=FakeFactory(model), prompt="")

    with client_with(settings, transcriber) as client:
        client.post("/v1/transcribe", content=wav_bytes(1), headers={**OCTET, **auth})

    assert model.calls[0]["initial_prompt"] is None


@pytest.mark.parametrize("name", ["medium", "large-v3-turbo"])
def test_d62_chosen_model_is_read_from_its_own_volume_folder(tmp_path, name):
    settings = Settings(
        ai_service_token=TEST_TOKEN, whisper_model=name, whisper_model_dir=str(tmp_path)
    )

    transcriber = WhisperTranscriber(settings)

    assert transcriber.model_name == f"faster-whisper-{name}"
    statuses = [transcriber.status]
    (tmp_path / name).mkdir()
    (tmp_path / name / COMPLETE_MARKER).touch()
    statuses.append(transcriber.status)
    assert statuses == ["missing", "ready"]


# Model download (D-59) ------------------------------------------------------------------


def test_ia10_prefetch_downloads_once_and_marks_ready(tmp_path):
    settings = ready_settings(tmp_path)
    settings = settings.model_copy(update={"whisper_model_dir": str(tmp_path / "fresh")})
    gate = threading.Event()
    calls: list[tuple[str, str]] = []

    def downloader(size: str, output_dir: str) -> None:
        calls.append((size, output_dir))
        gate.wait(2)

    model = FakeModel(["texte"])
    factory = FakeFactory(model)
    transcriber = WhisperTranscriber(settings, downloader=downloader, model_factory=factory)
    assert transcriber.status == "missing"

    thread = transcriber.prefetch()
    assert thread is not None
    assert transcriber.status == "downloading"  # type: ignore[comparison-overlap]
    assert transcriber.prefetch() is None  # never two downloads
    gate.set()
    thread.join(2)

    assert transcriber.status == "ready"
    assert calls == [("small", str(tmp_path / "fresh" / "small"))]
    # Loaded right after the download: the first dictation does not pay the load (IA-10).
    assert len(factory.calls) == 1


def test_ia10_prefetch_loads_an_already_downloaded_model(tmp_path, model):
    factory = FakeFactory(model)
    transcriber = WhisperTranscriber(ready_settings(tmp_path), model_factory=factory)

    thread = transcriber.prefetch()
    assert thread is not None
    thread.join(2)

    assert len(factory.calls) == 1
    assert transcriber.status == "ready"


def test_ia10_warm_failure_is_logged_and_retried_on_use(tmp_path, model, caplog):
    factory = FakeFactory(model, fail_on={"cpu"})
    transcriber = WhisperTranscriber(ready_settings(tmp_path), model_factory=factory)

    with caplog.at_level(logging.INFO, logger="medicab_ai"):
        transcriber.warm()

    [record] = [r for r in caplog.records if r.msg == "whisper_load"]
    assert record.__dict__["result"] == "error"
    factory.fail_on.clear()
    transcriber.warm()
    assert len(factory.calls) == 2


def test_ia10_prefetch_failure_is_logged_and_status_missing(tmp_path, caplog):
    settings = Settings(
        ai_service_token=TEST_TOKEN, ai_device="cpu", whisper_model_dir=str(tmp_path / "m")
    )

    def offline(_size: str, _output_dir: str) -> None:
        raise OSError("Network is unreachable")

    transcriber = WhisperTranscriber(settings, downloader=offline)
    with caplog.at_level(logging.INFO, logger="medicab_ai"):
        thread = transcriber.prefetch()
        assert thread is not None
        thread.join(2)

    assert transcriber.status == "missing"
    [record] = [r for r in caplog.records if r.msg == "whisper_download"]
    assert record.__dict__["error_type"] == "OSError"
    assert record.__dict__["result"] == "error"


def test_ia10_prefetch_unwritable_volume_is_logged_not_raised(tmp_path, caplog):
    blocker = tmp_path / "not-a-dir"
    blocker.write_text("file in the way")
    settings = Settings(
        ai_service_token=TEST_TOKEN, ai_device="cpu", whisper_model_dir=str(blocker)
    )
    transcriber = WhisperTranscriber(settings, downloader=lambda *_: None)

    with caplog.at_level(logging.INFO, logger="medicab_ai"):
        thread = transcriber.prefetch()
        assert thread is not None
        thread.join(2)

    assert transcriber.status == "missing"
    assert [r.__dict__["result"] for r in caplog.records if r.msg == "whisper_download"] == [
        "error"
    ]


def test_ia10_startup_starts_prefetch_when_enabled(tmp_path, monkeypatch):
    started: list[bool] = []
    monkeypatch.setattr(WhisperTranscriber, "prefetch", lambda self: started.append(True))
    settings = Settings(
        ai_service_token=TEST_TOKEN,
        ai_device="cpu",
        whisper_model_dir=str(tmp_path / "m"),
        whisper_prefetch=True,
    )

    with TestClient(create_app(settings)):
        pass

    assert started == [True]


# `/health` (D-29: never fails, reports the device and where Ollama runs) ----------------


def test_ia10_health_reports_ready_cuda_transcriber(tmp_path, ollama_mock):
    settings = ready_settings(tmp_path)
    settings = settings.model_copy(update={"ollama_base_url": "http://ollama.test:11434"})
    transcriber = WhisperTranscriber(settings, gpu_count=lambda: 1)
    transcriber.device, transcriber.compute_type = "cuda", "float16"
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    ollama_mock.get("/api/ps").respond(200, json={"models": []})

    with client_with(settings, transcriber) as client:
        body = client.get("/health").json()

    assert body["whisper_status"] == "ready"
    assert body["whisper_device"] == "cuda"
    assert body["whisper_compute_type"] == "float16"
    assert body["ollama_processor"] == "not_loaded"


@pytest.mark.parametrize(
    ("ps", "expected"),
    [
        ({"models": [{"name": "ministral-3:3b", "size": 100, "size_vram": 100}]}, "gpu"),
        ({"models": [{"model": "ministral-3:3b", "size": 100, "size_vram": 0}]}, "cpu"),
        ({"models": [{"name": "ministral-3:3b", "size": 100, "size_vram": 40}]}, "mixed"),
        ({"models": [{"name": "llama3.2:3b", "size": 100, "size_vram": 100}]}, "not_loaded"),
        ({"models": []}, "not_loaded"),
        ({}, "not_loaded"),
        ({"models": "nope"}, "unavailable"),
        ({"models": [{"name": "ministral-3:3b", "size": "big"}]}, "unavailable"),
        ({"models": [{"name": "ministral-3:3b", "size": True, "size_vram": 0}]}, "unavailable"),
    ],
)
def test_ia10_health_ollama_processor_from_api_ps(client, ollama_mock, ps, expected):
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    ollama_mock.get("/api/ps").respond(200, json=ps)

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["ollama_processor"] == expected


def test_ia10_health_ps_garbage_still_200(client, ollama_mock):
    ollama_mock.get("/api/tags").respond(200, json={"models": []})
    ollama_mock.get("/api/ps").respond(200, text="<html>")

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json()["ollama"] == "up"
    assert response.json()["ollama_processor"] == "unavailable"

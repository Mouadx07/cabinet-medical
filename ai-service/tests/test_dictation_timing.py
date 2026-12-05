"""IA-10 timing script (T-51): ratio, verdict and exit codes, with a fake transcriber."""

import io
from pathlib import Path
from typing import Any

import pytest

from app.transcription import Transcript
from eval import dictation_timing
from eval.dictation_timing import Timing, line, main


def test_ia10_ratio_and_verdict():
    assert Timing("a.wav", 40.0, 9_000).ratio == pytest.approx(0.225)
    assert Timing("a.wav", 40.0, 60_000).passed is True  # exactly 1.5 x
    assert Timing("a.wav", 40.0, 60_001).passed is False
    assert Timing("a.wav", 0.0, 1_000).ratio == 0.0


def test_ia10_line_names_file_ratio_and_device():
    text = line(Timing("dictee.wav", 44.2, 9_400), "cpu", "int8")

    assert text == (
        "dictee.wav: audio 44.2 s, transcription 9.4 s, ratio 0.21 (max 1.5) OK [cpu/int8]"
    )
    assert "TROP LENT" in line(Timing("x.wav", 10.0, 20_000), "cpu", "int8")


class FakeTranscriber:
    def __init__(self, settings: Any, *, ready: bool = True, ms: int = 1_000) -> None:
        self.settings = settings
        self.ready = ready
        self.ms = ms
        self.device, self.compute_type = "cpu", "int8"
        self.calls = 0

    def prefetch(self) -> None:
        return None

    async def transcribe(self, audio: bytes) -> Transcript:
        self.calls += 1
        return Transcript("texte", "faster-whisper-small", "cpu", "int8", 10.0, self.ms)


@pytest.fixture
def wav(tmp_path: Path) -> Path:
    path = tmp_path / "dictee.wav"
    path.write_bytes(b"RIFF")
    return path


def test_ia10_main_passes_and_warms_up_once(monkeypatch, wav, tmp_path):
    made: list[FakeTranscriber] = []

    def factory(settings: Any) -> FakeTranscriber:
        made.append(FakeTranscriber(settings))
        return made[-1]

    monkeypatch.setattr(dictation_timing, "WhisperTranscriber", factory)
    out = io.StringIO()

    code = main([str(wav), "--model-dir", str(tmp_path)], out)

    assert code == 0
    assert "ratio 0.10 (max 1.5) OK" in out.getvalue()
    assert made[0].calls == 2  # warm-up + measured
    assert made[0].settings.whisper_prefetch is False


def test_ia10_main_fails_when_too_slow(monkeypatch, wav):
    monkeypatch.setattr(
        dictation_timing, "WhisperTranscriber", lambda s: FakeTranscriber(s, ms=16_000)
    )
    out = io.StringIO()

    assert main([str(wav), "--no-warmup"], out) == 1
    assert "TROP LENT" in out.getvalue()


def test_ia10_main_without_model_exits_2(monkeypatch, wav):
    monkeypatch.setattr(
        dictation_timing, "WhisperTranscriber", lambda s: FakeTranscriber(s, ready=False)
    )
    out = io.StringIO()

    assert main([str(wav), "--download"], out) == 2
    assert "--download" in out.getvalue()

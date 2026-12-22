"""Local dictation with faster-whisper (T-51, M-15, IA-F2, IA-10, D-59).

- Device: `AI_DEVICE=auto` uses CUDA (float16) when ctranslate2 sees an NVIDIA GPU,
  otherwise the CPU (int8). A CUDA model that fails to load falls back to the CPU.
- Model: `WHISPER_MODEL` (small, medium or large-v3-turbo; default chosen by
  `make eval-dictation`, D-62), stored in a named volume (D-59). When it is absent, a
  background thread downloads it once at start-up; transcription then runs offline. Until it
  is ready, `/v1/transcribe` answers `ai_unavailable` (IA-04).
- Accuracy (D-62): a versioned French medical `initial_prompt` (`prompts/dictation_v1.txt`)
  primes the vocabulary and abbreviations; VAD on, no conditioning on previous text, so a
  misheard segment does not drag the next ones (and silence is not filled with the prompt).
- Audio is never stored (IA-10): the bytes are decoded from memory (`io.BytesIO`), never
  written to a file, and dropped with the request. Logs carry metadata only (IA-07).
"""

import asyncio
import io
import logging
import threading
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Protocol

import anyio.to_thread

from app import metrics
from app.config import Settings
from app.errors import ServiceError
from app.prompts import DICTATION_PROMPT_VERSION, load_prompt

logger = logging.getLogger("medicab_ai.transcription")

Device = Literal["cpu", "cuda"]
WhisperStatus = Literal["ready", "downloading", "missing"]

SAMPLE_RATE = 16_000
LANGUAGE = "fr"
BEAM_SIZE = 5
# Written after a complete download: a half-downloaded model is never loaded.
COMPLETE_MARKER = ".complete"

# Accepted above `transcribe_max_seconds` (D-59): a dictation auto-stopped at 60 s lasts
# 60.0 s plus the timer's lateness and the container's padding.
DURATION_TOLERANCE_SECONDS = 2.0

COMPUTE_TYPES: dict[Device, str] = {"cuda": "float16", "cpu": "int8"}


def cuda_device_count() -> int:
    """NVIDIA GPUs visible to ctranslate2; 0 when it is missing or CUDA is broken."""
    try:
        import ctranslate2

        return int(ctranslate2.get_cuda_device_count())
    except Exception:
        return 0


def resolve_device(setting: str, gpu_count: Callable[[], int] = cuda_device_count) -> Device:
    """`auto` → `cuda` when a GPU is visible, else `cpu`. Explicit values are honoured."""
    if setting == "cuda":
        return "cuda"
    if setting == "cpu":
        return "cpu"
    return "cuda" if gpu_count() > 0 else "cpu"


class Segment(Protocol):
    text: str


class SpeechModel(Protocol):
    def transcribe(self, audio: Any, **options: Any) -> tuple[Iterable[Segment], Any]: ...


ModelFactory = Callable[..., SpeechModel]
Decoder = Callable[[io.BytesIO], Any]
Downloader = Callable[[str, str], Any]


def _whisper_model(*args: Any, **kwargs: Any) -> SpeechModel:
    from faster_whisper import WhisperModel

    model: SpeechModel = WhisperModel(*args, **kwargs)
    return model


def _decode(source: io.BytesIO) -> Any:
    from faster_whisper import decode_audio

    return decode_audio(source, sampling_rate=SAMPLE_RATE)


def _download(size: str, output_dir: str) -> Any:
    from faster_whisper import download_model

    return download_model(size, output_dir=output_dir)


@dataclass(frozen=True)
class Transcript:
    text: str
    model: str
    device: Device
    compute_type: str
    audio_seconds: float
    duration_ms: int


class WhisperTranscriber:
    def __init__(
        self,
        settings: Settings,
        *,
        gpu_count: Callable[[], int] = cuda_device_count,
        model_factory: ModelFactory = _whisper_model,
        decoder: Decoder = _decode,
        downloader: Downloader = _download,
        prompt: str | None = None,
    ) -> None:
        self.model_name = f"faster-whisper-{settings.whisper_model}"
        self.device: Device = resolve_device(settings.ai_device, gpu_count)
        self.compute_type = COMPUTE_TYPES[self.device]
        self._size = settings.whisper_model
        self._dir = Path(settings.whisper_model_dir) / settings.whisper_model
        self._threads = settings.whisper_cpu_threads
        self._max_seconds = settings.transcribe_max_seconds
        self._timeout = settings.transcribe_timeout
        self._factory = model_factory
        self._decoder = decoder
        self._downloader = downloader
        self._model: SpeechModel | None = None
        self._load_lock = threading.Lock()
        self._run_lock = threading.Lock()
        self._slot = asyncio.Semaphore(1)
        self._downloading = False
        # Loaded once; a missing prompt file stops the service from starting (IA-07).
        self.prompt_version = DICTATION_PROMPT_VERSION
        if prompt is None:
            prompt = load_prompt(DICTATION_PROMPT_VERSION, extension="txt")
        self._prompt = prompt

    # Model files ---------------------------------------------------------------------------

    @property
    def ready(self) -> bool:
        return (self._dir / COMPLETE_MARKER).is_file()

    @property
    def status(self) -> WhisperStatus:
        if self.ready:
            return "ready"
        return "downloading" if self._downloading else "missing"

    def prefetch(self) -> threading.Thread | None:
        """Get the model ready in the background: download it when absent, then load it, so
        the first dictation after a start is not slowed by the load (IA-10). Never raises."""
        if self._downloading:
            return None
        ready = self.ready
        self._downloading = not ready
        target = self.warm if ready else self._download_now
        thread = threading.Thread(target=target, name="whisper-prefetch", daemon=True)
        thread.start()
        return thread

    def warm(self) -> None:
        """Load the model now (logged, never raises); a failure is retried on first use."""
        started = time.perf_counter()
        try:
            self._load()
            logger.info("whisper_load", extra=self._meta(started, "ok"))
        except Exception as exc:
            meta = self._meta(started, "error")
            logger.warning("whisper_load", extra={**meta, "error_type": type(exc).__name__})

    def _download_now(self) -> None:
        started = time.perf_counter()
        try:
            self._dir.mkdir(parents=True, exist_ok=True)
            self._downloader(self._size, str(self._dir))
            (self._dir / COMPLETE_MARKER).touch()
            logger.info("whisper_download", extra=self._meta(started, "ok"))
        except Exception as exc:
            meta = self._meta(started, "error")
            logger.warning("whisper_download", extra={**meta, "error_type": type(exc).__name__})
        finally:
            self._downloading = False
        if self.ready:
            self.warm()

    # Transcription -------------------------------------------------------------------------

    async def transcribe(self, audio: bytes) -> Transcript:
        """French text of the audio. Raises `ServiceError` with a controlled code."""
        if not self.ready:
            raise ServiceError(503, "ai_unavailable")
        started = time.perf_counter()
        try:
            # One dictation at a time: a second one waits, within its own deadline (IA-04).
            async with asyncio.timeout(self._timeout), self._slot:
                return await anyio.to_thread.run_sync(
                    self._run, audio, started, abandon_on_cancel=True
                )
        except TimeoutError:
            logger.warning("whisper_transcribe", extra=self._meta(started, "timeout"))
            raise ServiceError(504, "ai_timeout") from None

    def _run(self, audio: bytes, started: float) -> Transcript:
        with self._run_lock:
            samples = self._decode_checked(audio, started)
            audio_seconds = round(len(samples) / SAMPLE_RATE, 2)
            try:
                model = self._load()
                segments, _info = model.transcribe(
                    samples,
                    language=LANGUAGE,
                    beam_size=BEAM_SIZE,
                    vad_filter=True,
                    condition_on_previous_text=False,
                    initial_prompt=self._prompt or None,
                )
                text = " ".join(part for s in segments if (part := s.text.strip()))
            except Exception as exc:
                metrics.observe_transcription_ratio(time.perf_counter() - started, audio_seconds)
                meta = self._meta(started, "error", audio_seconds)
                logger.error("whisper_transcribe", extra={**meta, "error_type": type(exc).__name__})
                raise ServiceError(503, "ai_unavailable") from None
        result = Transcript(
            text=text,
            model=self.model_name,
            device=self.device,
            compute_type=self.compute_type,
            audio_seconds=audio_seconds,
            duration_ms=_elapsed_ms(started),
        )
        metrics.observe_transcription_ratio(time.perf_counter() - started, audio_seconds)
        logger.info("whisper_transcribe", extra=self._meta(started, "ok", audio_seconds))
        return result

    def _decode_checked(self, audio: bytes, started: float) -> Any:
        try:
            samples = self._decoder(io.BytesIO(audio))
        except Exception as exc:
            meta = self._meta(started, "invalid_audio")
            logger.warning("whisper_transcribe", extra={**meta, "error_type": type(exc).__name__})
            raise ServiceError(422, "audio_invalid") from None
        if len(samples) == 0:
            raise ServiceError(422, "audio_empty")
        # The browser stops on its 60th one-second tick, a little late; containers pad too.
        if len(samples) / SAMPLE_RATE > self._max_seconds + DURATION_TOLERANCE_SECONDS:
            raise ServiceError(422, "audio_too_long")
        return samples

    def _load(self) -> SpeechModel:
        with self._load_lock:
            if self._model is None:
                self._model = self._create()
            return self._model

    def _create(self) -> SpeechModel:
        try:
            return self._new_model(self.device)
        except Exception as exc:
            if self.device != "cuda":
                raise
            # Clean fallback: CUDA libraries or driver missing in the container.
            logger.warning(
                "whisper_cuda_fallback",
                extra={"device": "cpu", "error_type": type(exc).__name__},
            )
            self.device = "cpu"
            self.compute_type = COMPUTE_TYPES["cpu"]
            return self._new_model("cpu")

    def _new_model(self, device: Device) -> SpeechModel:
        return self._factory(
            str(self._dir),
            device=device,
            compute_type=COMPUTE_TYPES[device],
            cpu_threads=self._threads,
            local_files_only=True,
        )

    def _meta(
        self, started: float, result: str, audio_seconds: float | None = None
    ) -> dict[str, Any]:
        return {
            "model": self.model_name,
            "device": self.device,
            "compute_type": self.compute_type,
            "prompt_version": self.prompt_version,
            "audio_seconds": audio_seconds,
            "duration_ms": _elapsed_ms(started),
            "result": result,
        }


def _elapsed_ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)

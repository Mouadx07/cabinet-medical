"""IA-10 timing check: transcription time ≤ 1.5 x the audio length (T-51, D-59).

    python -m eval.dictation_timing recording.wav [more.wav …] [--model-dir DIR] [--device auto]

Runs each file through `WhisperTranscriber`, the code path of `/v1/transcribe` (same model,
device detection, decoding and options). The first file is transcribed once more first, not
counted, so the model load is not measured (`--no-warmup` to keep it). Prints one line per
file and exits 1 when one ratio is above 1.5. The model must already be in `--model-dir`
(downloaded by the ai-service at first start, or here with `--download`). Use fictitious
recordings only: the audio and the text are never written anywhere.
"""

import argparse
import asyncio
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

from app.config import Settings
from app.transcription import Transcript, WhisperTranscriber

IA10_MAX_RATIO = 1.5


@dataclass(frozen=True)
class Timing:
    name: str
    audio_seconds: float
    duration_ms: int

    @property
    def ratio(self) -> float:
        return (self.duration_ms / 1000) / self.audio_seconds if self.audio_seconds else 0.0

    @property
    def passed(self) -> bool:
        return self.ratio <= IA10_MAX_RATIO


def timing_of(name: str, transcript: Transcript) -> Timing:
    return Timing(name, transcript.audio_seconds, transcript.duration_ms)


def line(timing: Timing, device: str, compute_type: str) -> str:
    verdict = "OK" if timing.passed else "TROP LENT"
    return (
        f"{timing.name}: audio {timing.audio_seconds:.1f} s, transcription "
        f"{timing.duration_ms / 1000:.1f} s, ratio {timing.ratio:.2f} "
        f"(max {IA10_MAX_RATIO}) {verdict} [{device}/{compute_type}]"
    )


async def measure(
    transcriber: WhisperTranscriber, files: Sequence[Path], *, warmup: bool = True
) -> list[Timing]:
    if warmup and files:
        await transcriber.transcribe(files[0].read_bytes())
    return [timing_of(f.name, await transcriber.transcribe(f.read_bytes())) for f in files]


def main(argv: Sequence[str] | None = None, out: TextIO = sys.stdout) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--model-dir", default="/models/whisper")
    parser.add_argument("--model", default="small")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"])
    parser.add_argument("--download", action="store_true", help="download the model if absent")
    parser.add_argument("--no-warmup", action="store_true")
    args = parser.parse_args(argv)
    settings = Settings(
        ai_service_token="-" * 32,
        ai_device=args.device,
        whisper_model=args.model,
        whisper_model_dir=args.model_dir,
        whisper_prefetch=False,
        transcribe_timeout=600,
    )
    transcriber = WhisperTranscriber(settings)
    if not transcriber.ready and args.download:
        thread = transcriber.prefetch()
        if thread is not None:
            thread.join()
    if not transcriber.ready:
        print(f"Modèle absent de {args.model_dir} (ajoutez --download).", file=out)
        return 2
    timings = asyncio.run(measure(transcriber, args.files, warmup=not args.no_warmup))
    for timing in timings:
        print(line(timing, transcriber.device, transcriber.compute_type), file=out)
    return 0 if all(t.passed for t in timings) else 1


if __name__ == "__main__":
    raise SystemExit(main())

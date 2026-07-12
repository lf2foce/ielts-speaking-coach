"""Deterministic audio measurements — computed in code, never by an LLM.

Spec §2 splits the evidence pack into features the graders *receive* and
interpretations they *make*. Everything in this module is the former: an
energy-based pass over the waveform that yields the same numbers every time it
runs, so a grader can be held to them (§5.1 — "graders may interpret but never
contradict them").
"""

from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
import wave
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np

from app.config import PAUSE_THRESHOLD_SECONDS

SAMPLE_RATE = 16_000
FRAME_MS = 20
FRAME_LEN = SAMPLE_RATE * FRAME_MS // 1000


@dataclass
class Pause:
    start_s: float
    end_s: float
    duration_s: float
    # Spec §3's position class (turn_initial / clause_boundary / mid_clause /
    # mid_clause_abandonment). Deriving it needs word-level timings to know
    # whether a pause fell inside a clause — the v1 Gemini-only transcription
    # path has none, so it is left unset and `pause_classification_available`
    # on the parent stays False. Wiring a word-timestamped STT (Deepgram,
    # Google STT) fills this in without touching anything downstream.
    position_class: str | None = None


@dataclass
class AudioFeatures:
    duration_s: float
    speech_s: float
    silence_s: float

    pauses: list[Pause] = field(default_factory=list)
    pause_count: int = 0
    pause_total_s: float = 0.0
    longest_pause_s: float = 0.0

    # Spec §2.6 — audio quality feeds hold logic, not scoring.
    snr_db: float = 0.0
    clipping_ratio: float = 0.0

    # Honest marker for the graders: without this, a grader must not
    # award or deduct for hesitation (spec §3, final line).
    pause_classification_available: bool = False

    def to_dict(self) -> dict:
        data = asdict(self)
        data["pauses"] = [asdict(p) for p in self.pauses]
        return data


def _decode_to_wav(source: Path) -> Path:
    """Browsers record webm/opus, which Gemini won't accept and we can't read
    as PCM — normalise to 16 kHz mono WAV first."""
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg is required to decode browser audio but was not found on PATH")

    target = Path(tempfile.mkdtemp()) / "audio.wav"
    subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", str(source),
            "-ac", "1", "-ar", str(SAMPLE_RATE),
            "-c:a", "pcm_s16le",
            str(target),
        ],
        check=True,
    )
    return target


def _read_samples(wav_path: Path) -> np.ndarray:
    with wave.open(str(wav_path), "rb") as wf:
        raw = wf.readframes(wf.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def _frame_energies(samples: np.ndarray) -> np.ndarray:
    usable = len(samples) - (len(samples) % FRAME_LEN)
    if usable == 0:
        return np.zeros(0, dtype=np.float32)
    frames = samples[:usable].reshape(-1, FRAME_LEN)
    return np.sqrt(np.mean(frames**2, axis=1))


def _speech_mask(energies: np.ndarray) -> np.ndarray:
    """Split frames into speech/silence with a noise-floor-relative threshold.

    A fixed cutoff would misjudge a quiet recording as pure silence and a noisy
    one as wall-to-wall speech, so the threshold is anchored to each clip's own
    noise floor.
    """
    if energies.size == 0:
        return np.zeros(0, dtype=bool)

    noise_floor = float(np.percentile(energies, 10))
    peak = float(np.percentile(energies, 95))
    if peak <= noise_floor:
        return np.zeros_like(energies, dtype=bool)

    threshold = noise_floor + 0.15 * (peak - noise_floor)
    return energies > threshold


def _collect_pauses(mask: np.ndarray) -> list[Pause]:
    """Silent runs at or above the spec §3 threshold, with their positions."""
    pauses: list[Pause] = []
    frame_s = FRAME_MS / 1000
    run_start: int | None = None

    for i, is_speech in enumerate(mask):
        if not is_speech and run_start is None:
            run_start = i
        elif is_speech and run_start is not None:
            _maybe_add_pause(pauses, run_start, i, frame_s)
            run_start = None

    # A trailing silence is the candidate having stopped talking, not a pause
    # inside their turn — so it is deliberately not inventoried.
    return pauses


def _maybe_add_pause(pauses: list[Pause], start: int, end: int, frame_s: float) -> None:
    duration = (end - start) * frame_s
    if duration < PAUSE_THRESHOLD_SECONDS:
        return
    # A leading silence is the candidate not having started yet; drop it so it
    # isn't mistaken for hesitation.
    if start == 0:
        return
    pauses.append(
        Pause(start_s=round(start * frame_s, 2), end_s=round(end * frame_s, 2),
              duration_s=round(duration, 2))
    )


def _snr_db(energies: np.ndarray, mask: np.ndarray) -> float:
    speech = energies[mask]
    noise = energies[~mask]
    if speech.size == 0 or noise.size == 0:
        return 0.0
    signal_power = float(np.mean(speech**2))
    noise_power = float(np.mean(noise**2))
    if noise_power <= 0 or signal_power <= 0:
        return 0.0
    return round(10 * math.log10(signal_power / noise_power), 1)


def extract(audio_path: Path) -> AudioFeatures:
    """Measure one part's recording."""
    wav_path = _decode_to_wav(audio_path)
    samples = _read_samples(wav_path)

    duration_s = len(samples) / SAMPLE_RATE
    energies = _frame_energies(samples)
    mask = _speech_mask(energies)
    frame_s = FRAME_MS / 1000

    speech_s = float(np.sum(mask)) * frame_s
    pauses = _collect_pauses(mask)
    clipping_ratio = float(np.mean(np.abs(samples) >= 0.99)) if samples.size else 0.0

    return AudioFeatures(
        duration_s=round(duration_s, 2),
        speech_s=round(speech_s, 2),
        silence_s=round(duration_s - speech_s, 2),
        pauses=pauses,
        pause_count=len(pauses),
        pause_total_s=round(sum(p.duration_s for p in pauses), 2),
        longest_pause_s=round(max((p.duration_s for p in pauses), default=0.0), 2),
        snr_db=_snr_db(energies, mask),
        clipping_ratio=round(clipping_ratio, 4),
        pause_classification_available=False,
    )

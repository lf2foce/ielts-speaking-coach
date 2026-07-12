"""Gemini calls: transcription, and the v1 stand-in for acoustic pronunciation.

Calls go through the SDK's async API (`client.aio`). The synchronous client is
not safe to fan out across a thread pool — its underlying HTTP client gets
closed out from under the in-flight requests, which surfaces as
"Cannot send a request, as the client has been closed" once a real session
scores several parts at once.

The pronunciation path here is a deliberate compromise. Spec §2.5/§4.4 calls for
a vendor engine's word- and phoneme-level accuracy plus a prosody score; Gemini
gives none of that, only an impression from listening. So its read is recorded
with `engine="gemini-listening"` and always drags the result into human review
(see `holds.py`) — it informs a reviewer, it does not release a score.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from google import genai
from google.genai import types

from app.config import (
    GEMINI_TIMEOUT_MS,
    GOOGLE_API_KEY,
    GRADER_TEMPERATURE,
    TRANSCRIBE_MODEL,
)

_client: genai.Client | None = None


def client() -> genai.Client:
    global _client
    if _client is None:
        if not GOOGLE_API_KEY:
            raise RuntimeError("GOOGLE_API_KEY is not set — copy api/.env.example to api/.env")
        # Without an explicit timeout a stalled call hangs the whole scoring
        # request, and the candidate watches "Marking…" forever.
        _client = genai.Client(
            api_key=GOOGLE_API_KEY,
            http_options=types.HttpOptions(timeout=GEMINI_TIMEOUT_MS),
        )
    return _client


def _transcode(source: Path) -> bytes:
    """Gemini rejects the webm/opus a browser records, so normalise to WAV."""
    if shutil.which("ffmpeg") is None:
        raise RuntimeError("ffmpeg is required to transcode browser audio but was not found")

    with tempfile.TemporaryDirectory() as tmp:
        target = Path(tmp) / "audio.wav"
        subprocess.run(
            [
                "ffmpeg", "-hide_banner", "-loglevel", "error",
                "-i", str(source),
                "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le",
                str(target),
            ],
            check=True,
        )
        return target.read_bytes()


async def _audio_part(audio_path: Path) -> types.Part:
    # ffmpeg is blocking, so it goes to a thread; the Gemini call itself does not.
    audio_bytes = await asyncio.to_thread(_transcode, audio_path)
    return types.Part.from_bytes(data=audio_bytes, mime_type="audio/wav")


TRANSCRIBE_PROMPT = """\
Transcribe this English-language speaking-test recording verbatim.

Rules:
- Transcribe exactly what the candidate said, including fillers ("um", "uh"),
  false starts, and repeated words. Do not tidy, correct, or complete their
  speech — the transcript is scoring evidence, and cleaning it up would erase
  the very features being measured.
- Do not add punctuation that implies fluency the speaker did not show.
- If a stretch is unintelligible, write [inaudible].
- Output the transcript text only, with no preamble or commentary.
"""


async def transcribe(audio_path: Path) -> str:
    response = await client().aio.models.generate_content(
        model=TRANSCRIBE_MODEL,
        contents=[await _audio_part(audio_path), TRANSCRIBE_PROMPT],
        config=types.GenerateContentConfig(temperature=0.0),
    )
    return (response.text or "").strip()


PRONUNCIATION_PROMPT = """\
You are listening to a candidate in an English speaking placement test.

Judge ONLY pronunciation, and only as it affects a listener's ability to
understand. Apply these rules strictly:

- ACCENT IS NEVER PENALISED. A strong regional or first-language accent that
  remains intelligible is not a fault. Judge intelligibility, never accent.
- Consider: chunking into meaningful units, rhythm and stress-timing, word and
  sentence stress, intonation, individual word and sound production, and how
  much effort the listener must make.

Return JSON only:
{
  "intelligibility_band": <number 0-9>,
  "listener_effort": "<none|slight|moderate|high>",
  "observations": ["<specific, evidence-based observation>", ...],
  "confidence": <number 0-1>
}

Be conservative with confidence: you are judging by ear, without phoneme-level
measurement, so a confident band is rarely justified.
"""


async def pronunciation_read(audio_path: Path) -> dict:
    """Gemini's by-ear impression. NOT a substitute for an acoustic engine —
    always paired with a hold (spec §4.4 divergence rule)."""
    response = await client().aio.models.generate_content(
        model=TRANSCRIBE_MODEL,
        contents=[await _audio_part(audio_path), PRONUNCIATION_PROMPT],
        config=types.GenerateContentConfig(
            temperature=GRADER_TEMPERATURE,
            response_mime_type="application/json",
        ),
    )
    data = json.loads(response.text or "{}")
    data["engine"] = "gemini-listening"
    data["phoneme_scores_available"] = False
    return data

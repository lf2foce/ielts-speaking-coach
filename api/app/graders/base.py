"""Shared grader plumbing: the evidence pack a grader sees, and the call itself.

Spec §5.4 — transcript-only identity: no name, email, DOB or school reaches a
grader prompt. The evidence pack is assembled here precisely so that rule is
enforced in one place rather than trusted to each prompt.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import TypeVar

from google.genai import types
from pydantic import BaseModel

from app.config import GRADER_MODEL, GRADER_TEMPERATURE
from app.services.gemini import client

RUBRIC_DIR = Path(__file__).resolve().parent.parent / "rubrics"

T = TypeVar("T", bound=BaseModel)


def load_rubric(filename: str) -> str:
    return (RUBRIC_DIR / filename).read_text()


def format_evidence_pack(parts: list[dict]) -> str:
    """Render the per-part evidence a grader reasons over.

    Only test content and measurements go in — never who the candidate is.
    """
    blocks = []
    for part in parts:
        audio = part["audio_features"]
        text = part["text_features"]

        if audio["pause_classification_available"]:
            pause_note = "Pause position classes are available; use them."
        elif audio["pause_count"] == 0:
            # Guard against the grader reaching for "noticeable pauses" out of
            # descriptor habit when the measurement says there were none — that
            # would be contradicting a computed feature, which §5.1 forbids.
            pause_note = (
                "NO pauses of 0.5s or longer were measured in this part. You may NOT "
                "cite pausing or hesitation-by-pausing as evidence here — the measurement "
                "says there was none. Fillers and repetitions are separate, measured "
                "features, and you may cite those."
            )
        else:
            pause_note = (
                "Pause position classes are UNAVAILABLE for this test (no word-level "
                "timings), so you cannot tell whether a pause was word-searching or "
                "idea-planning. You must NOT deduct for hesitation on the basis of "
                "pausing — you may only note pause counts and durations as raw "
                "observations."
            )

        blocks.append(
            f"""
### {part["part_id"]} — {part["prompt"]}

TRANSCRIPT:
{part["transcript"] or "[no speech recorded]"}

COMPUTED FLUENCY FEATURES (measured in code — you may interpret these, never contradict them):
- speech rate: {text["speech_rate_wpm"]} wpm (whole turn, pauses included)
- articulation rate: {text["articulation_rate_wpm"]} wpm (speech only, pauses excluded)
- pauses >= 0.5s: {audio["pause_count"]} (total {audio["pause_total_s"]}s, longest {audio["longest_pause_s"]}s)
- immediate word repetitions: {text["immediate_repetition_count"]}
- fillers: {text["filler_count"]} ({text["filler_ratio_per_100"]} per 100 words)
- {pause_note}

COMPUTED LEXICAL FEATURES:
- words: {text["word_count"]}, unique: {text["unique_word_count"]}
- type-token ratio: {text["type_token_ratio"]} (length-corrected: {text["corrected_type_token_ratio"]})
- most frequent words: {text["most_common_words"]}

AUDIO QUALITY (for your awareness — does not affect the score):
- SNR: {audio["snr_db"]} dB, clipping: {audio["clipping_ratio"]}, speech: {audio["speech_s"]}s of {audio["duration_s"]}s
"""
        )

    return "\n".join(blocks)


def format_pronunciation_reads(reads: list[dict]) -> str:
    if not reads:
        return "No pronunciation read available."

    lines = [
        "PRONUNCIATION (by-ear read from an LLM listening to the audio — NOT an "
        "acoustic engine; there are no phoneme or prosody measurements. Treat it "
        "as one weak signal, and remember accent alone is never penalised):"
    ]
    for read in reads:
        lines.append(
            f"- {read.get('part_id')}: intelligibility band {read.get('intelligibility_band')}, "
            f"listener effort {read.get('listener_effort')}, "
            f"confidence {read.get('confidence')} — {'; '.join(read.get('observations') or [])}"
        )
    return "\n".join(lines)


async def run_grader(*, system_prompt: str, evidence: str, schema: type[T]) -> T:
    response = await client().aio.models.generate_content(
        model=GRADER_MODEL,
        contents=evidence,
        config=types.GenerateContentConfig(
            system_instruction=system_prompt,
            temperature=GRADER_TEMPERATURE,
            response_mime_type="application/json",
            response_schema=schema,
        ),
    )
    return schema.model_validate(json.loads(response.text or "{}"))

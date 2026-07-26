"""The scoring run: evidence pack → two independent graders → gate → feedback.

Order matters and is dictated by the spec:
- Both graders see the same evidence and neither sees the other (§1), so their
  agreement is worth something when it's checked.
- Feedback is generated only after scores are final and cannot alter them (§7).
"""

from __future__ import annotations

import asyncio

from app.config import (
    GRADER_MODEL,
    MAPPING_TABLE_VERSION,
    PROMPT_VERSION,
    RUBRIC_VERSION,
    SCORING_TIMEOUT_SECONDS,
)
from app.graders import ielts as grader_b
from app.graders import pathways as grader_a
from app.services import audio_features, feedback, gemini, holds, storage, text_features


async def _build_part_evidence(session_id: str, part: dict) -> dict:
    """Measure and transcribe one part. The audio is fetched from Blob into a
    temp file for the length of this call; the numpy work goes to a thread and
    the Gemini calls are async, so all five parts prepare concurrently."""
    async with storage.open_part_audio(session_id, part["part_id"]) as audio_path:
        audio, transcript, pronunciation = await asyncio.gather(
            asyncio.to_thread(audio_features.extract, audio_path),
            gemini.transcribe(audio_path),
            gemini.pronunciation_read(audio_path),
        )

    text = text_features.extract(
        transcript, duration_s=audio.duration_s, speech_s=audio.speech_s
    )

    return {
        "part_id": part["part_id"],
        "prompt": part["prompt"],
        "transcript": transcript,
        "audio_features": audio.to_dict(),
        "text_features": text.to_dict(),
        "pronunciation": pronunciation,
    }


async def score_session(session_id: str) -> dict:
    """Score one session. Bounded by SCORING_TIMEOUT_SECONDS so a stalled
    upstream call fails loudly instead of hanging the candidate's browser."""
    async with asyncio.timeout(SCORING_TIMEOUT_SECONDS):
        return await _score_session(session_id)


async def _score_session(session_id: str) -> dict:
    parts = await storage.list_parts(session_id)
    if not parts:
        raise ValueError(f"session {session_id} has no recorded parts")

    evidence = list(
        await asyncio.gather(*(_build_part_evidence(session_id, p) for p in parts))
    )
    pronunciation_reads = [
        {**p["pronunciation"], "part_id": p["part_id"]} for p in evidence
    ]

    # Independent by construction: neither grader receives the other's output.
    pathways_result, ielts_result = await asyncio.gather(
        grader_a.grade(evidence, pronunciation_reads),
        grader_b.grade(evidence, pronunciation_reads),
    )

    decision = holds.evaluate(parts=evidence, pathways=pathways_result, ielts=ielts_result)

    # Spec §7: feedback is generated after scores are final and cannot alter them.
    advice = feedback.build(ielts_result)

    await storage.save_result(
        session_id=session_id,
        evidence=evidence,
        pathways=pathways_result.model_dump(),
        ielts=ielts_result.model_dump(),
        feedback=advice,
        held=decision.held,
        hold_reasons=decision.reasons,
        rubric_version=RUBRIC_VERSION,
        mapping_table_version=MAPPING_TABLE_VERSION,
        grader_model=GRADER_MODEL,
        prompt_version=PROMPT_VERSION,
    )

    return await storage.get_result(session_id)

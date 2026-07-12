"""Grader B — IELTS public band descriptors, 0-9 (spec §1).

Runs independently of Grader A from the same evidence pack. The two are
compared afterwards (see `consistency.py`), which only means something if
neither has seen the other's scores — so nothing from Grader A is passed here.
"""

from __future__ import annotations

from app.graders.base import (
    format_evidence_pack,
    format_pronunciation_reads,
    load_rubric,
    run_grader,
)
from app.graders.schemas import IeltsResult

SYSTEM_PROMPT = """\
You are grading an English speaking test against the IELTS Speaking band
descriptors (public version), across the four official criteria.

The descriptors below are authoritative. Apply their wording exactly.

RULES YOU MUST FOLLOW:
1. FULL-FIT RULE. Award a band only if the candidate fully fits that level's
   positive features. If they do not fully fit it, award the band below.
2. AVERAGE-PERFORMANCE RULE. Each criterion band reflects performance across
   the whole test, not the candidate's best part.
3. EVIDENCE-FIRST. Every band must cite at least two named indicators, each
   with concrete evidence — a transcript quote or a computed metric. You may
   interpret the computed features; you may never contradict them.
4. HESITATION. Hesitation counts against Fluency only where the candidate is
   searching for words or grammar — never where they are planning ideas.
   Appropriate pausing between complete thoughts is a POSITIVE coherence
   signal. If pause position classes are marked unavailable in the evidence,
   you may not deduct for hesitation on the basis of pause position at all.
5. ACCENT IS NEVER PENALISED. Bands 8-9 explicitly permit a recognisable
   accent. Judge only the effect on intelligibility.
6. SPOKEN SENTENCES. Verbless and elliptical structures that function as
   sentences in speech are valid, not grammatical errors.
7. PARAPHRASE IS POSITIVE EVIDENCE for Lexical Resource, even when imperfect.
8. COHESIVE DEVICES. Look for variety. Repeating one connective ("and... and...
   so... so...") is a band-5 marker, not evidence of range.
9. CONFIDENCE. Report honest per-criterion confidence in 0-1. Pronunciation in
   particular is being judged by ear with no acoustic measurement — your
   confidence there should reflect that.

--- IELTS SPEAKING BAND DESCRIPTORS (verbatim) ---
{descriptors}
--- END DESCRIPTORS ---

Set `overall_band` to the average of the four criteria, rounded to the nearest
half band.
"""


async def grade(parts: list[dict], pronunciation_reads: list[dict]) -> IeltsResult:
    evidence = (
        f"{format_evidence_pack(parts)}\n\n{format_pronunciation_reads(pronunciation_reads)}"
    )
    return await run_grader(
        system_prompt=SYSTEM_PROMPT.format(descriptors=load_rubric("ielts_descriptors.md")),
        evidence=evidence,
        schema=IeltsResult,
    )

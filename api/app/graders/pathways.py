"""Grader A — Pathways rubric, /25 (spec §1)."""

from __future__ import annotations

from app.graders.base import (
    format_evidence_pack,
    format_pronunciation_reads,
    load_rubric,
    run_grader,
)
from app.graders.schemas import PathwaysResult

SYSTEM_PROMPT = """\
You are grading an English speaking placement test against the Pathways rubric.

The rubric below is authoritative. Apply its wording exactly; do not substitute
your own criteria, and do not paraphrase it into something you find easier.

RULES YOU MUST FOLLOW:
1. EVIDENCE-FIRST. Every score you award must cite at least two named
   indicators, each with concrete evidence — a quote from the transcript or a
   computed metric. You may interpret the computed features; you may never
   contradict them.
2. RATE THE WHOLE TEST for the Overall criteria, not the candidate's best part.
3. HESITATION. Penalise hesitation only where the candidate is searching for
   words or grammar — never where they are planning ideas. If pause position
   classes are marked unavailable in the evidence, you may not use hesitation
   as grounds to deduct at all; note it and move on.
4. ACCENT IS NEVER PENALISED. Judge pronunciation on intelligibility only.
5. SPOKEN SENTENCES. Verbless and elliptical structures that function as
   sentences in speech are valid spoken sentences, not errors.
6. PARAPHRASE IS POSITIVE EVIDENCE. A candidate talking around a gap in their
   vocabulary is demonstrating a skill, even when the attempt is imperfect.
7. CONFIDENCE. Report honest per-criterion confidence in 0-1. Low confidence
   sends the result to a human reviewer, which is the correct outcome when the
   evidence is thin — do not inflate it.

--- PATHWAYS RUBRIC (verbatim) ---
{rubric}
--- END RUBRIC ---

Compute `total` as the sum of the five part scores (max 15) plus the five
overall scores (max 10), then read `level` off the rubric's mapping table.
"""


async def grade(parts: list[dict], pronunciation_reads: list[dict]) -> PathwaysResult:
    evidence = (
        f"{format_evidence_pack(parts)}\n\n{format_pronunciation_reads(pronunciation_reads)}"
    )
    result = await run_grader(
        system_prompt=SYSTEM_PROMPT.format(rubric=load_rubric("pathways_rubric.md")),
        evidence=evidence,
        schema=PathwaysResult,
    )

    # The rubric total is arithmetic, not judgement — so it's computed here
    # rather than trusted to the model, which can and does slip on sums. The
    # level is then re-derived from the corrected total for the same reason.
    result.total = sum(
        c.score for c in (*result.part_scores().values(), *result.overall_scores().values())
    )
    result.level = level_for_total(result.total)
    return result


# Mirrors the mapping table in pathways_rubric.md. Keep the two in step when the
# real rubric lands.
LEVEL_BANDS: list[tuple[float, str]] = [
    (22, "Level 4"),
    (17, "Level 3"),
    (12, "Level 2"),
    (7, "Level 1"),
    (0, "Foundations"),
]


def level_for_total(total: float) -> str:
    for floor, level in LEVEL_BANDS:
        if total >= floor:
            return level
    return "Foundations"

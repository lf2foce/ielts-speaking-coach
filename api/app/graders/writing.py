"""IELTS Writing grader — the four Task-2 criteria, 0-9, from the public descriptors.

Text-only: unlike the speaking graders it sees no audio, so it uses `run_grader`
directly with a text evidence pack — the candidate's own prompt, their essay, and
the computed text features. Same evidence-first, ≥2-cited-indicators contract.
"""

from __future__ import annotations

from app.graders.base import load_rubric, run_grader
from app.graders.schemas import WritingResult

SYSTEM_PROMPT = """\
You are grading a piece of English writing against the IELTS Writing Task 2 band
descriptors (public version), across the four official criteria: Task Response,
Coherence and Cohesion, Lexical Resource, and Grammatical Range and Accuracy.

The descriptors below are authoritative. Apply their wording exactly.

RULES YOU MUST FOLLOW:
1. FULL-FIT RULE. Award a band only if the response fully fits that level's
   positive features; otherwise award the band below.
2. FOUR CRITERIA, INDEPENDENTLY. Judge each criterion on its own, then set
   `overall_band` to their average, rounded to the nearest half band.
3. EVIDENCE-FIRST. Every band cites at least two named indicators, each with
   concrete evidence — a quote from the essay or a computed metric. You may
   interpret the computed features; you may never contradict them.
4. TASK RESPONSE is judged against the candidate's OWN stated prompt (given
   below). Assess how fully the essay addresses THAT task. A missing prompt or an
   off-topic essay is a Task Response problem — still grade the other three.
5. LENGTH. A very short response cannot fully develop a position; reflect that in
   Task Response and in your confidence, rather than inventing detail.
6. CONFIDENCE. Report honest per-criterion confidence in 0-1.

--- IELTS WRITING BAND DESCRIPTORS (verbatim) ---
{descriptors}
--- END DESCRIPTORS ---
"""


def _evidence(prompt: str, essay: str, features: dict) -> str:
    return f"""\
WRITING PROMPT (the task the candidate set for themselves):
{prompt or "[no prompt provided]"}

THE CANDIDATE'S ESSAY:
{essay}

COMPUTED TEXT FEATURES (measured in code — interpret these, never contradict them):
- words: {features["word_count"]}, unique: {features["unique_word_count"]}
- type-token ratio: {features["type_token_ratio"]} (length-corrected: {features["corrected_type_token_ratio"]})
- most frequent words: {features["most_common_words"]}
"""


async def grade(prompt: str, essay_text: str, text_features: dict) -> WritingResult:
    return await run_grader(
        system_prompt=SYSTEM_PROMPT.format(
            descriptors=load_rubric("ielts_writing_descriptors.md")
        ),
        evidence=_evidence(prompt, essay_text, text_features),
        schema=WritingResult,
    )

# Rubrics — PLACEHOLDER CONTENT, NOT THE REAL RUBRICS

Spec §5.2 requires the **verbatim** rubric and descriptor text to be embedded in
the grader prompts, with no paraphrase layer. The two authoritative sources are:

1. **Pathways 2e Placement Test Answer Key & Rubrics** — the speaking rubric (/25)
2. **IELTS Speaking Band Descriptors (public version)** — bands 0–9

Neither document is in this repo yet. The files here are stand-ins written to
exercise the pipeline end to end — they are *not* the official wording, and any
band or level they produce is **not valid for placement**.

## To make scoring real

Drop the real text into these files, verbatim, then bump `RUBRIC_VERSION` in
`app/config.py` (spec §8 traceability: every released result records which
rubric version produced it).

- `pathways_rubric.md` — Parts 1–5 (0–3 each) + the 5 Overall criteria (0–2 each)
- `ielts_descriptors.md` — the four criteria across bands 0–9

Nothing else needs to change: the graders read these files at request time.

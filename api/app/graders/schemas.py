"""Grader output shapes.

Spec §5.3 requires structured output at temperature 0, and §5.1 requires every
score to cite at least two named indicators with evidence. Encoding both in the
schema means a grader that skips its evidence fails validation rather than
quietly returning an unsupported number.

Every score is an explicitly named field rather than a dict: Gemini's structured
output rejects open-ended maps (they compile to `additionalProperties`), and
naming each criterion also means a grader can't silently omit one.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class Evidence(BaseModel):
    indicator: str = Field(description="The named official indicator this cites")
    evidence: str = Field(description="A quote from the transcript or a computed metric")


class CriterionScore(BaseModel):
    score: float
    confidence: float = Field(ge=0.0, le=1.0, description="Honest self-reported confidence, 0-1")
    cited_evidence: list[Evidence] = Field(
        min_length=2, description="At least two named indicators with evidence"
    )


class PathwaysResult(BaseModel):
    """Grader A — Pathways rubric, /25."""

    # Parts 1-5, scored 0-3 each (15 points).
    part_1: CriterionScore
    part_2: CriterionScore
    part_3: CriterionScore
    part_4: CriterionScore
    part_5: CriterionScore

    # Five Overall criteria, scored 0-2 each (10 points).
    fluency: CriterionScore
    grammar: CriterionScore
    vocabulary: CriterionScore
    pronunciation: CriterionScore
    task_fulfilment: CriterionScore

    total: float = Field(description="Part scores (max 15) + overall scores (max 10)")
    level: str = Field(description="Pathways level, read off the rubric's mapping table")

    def part_scores(self) -> dict[str, CriterionScore]:
        return {
            "part_1": self.part_1,
            "part_2": self.part_2,
            "part_3": self.part_3,
            "part_4": self.part_4,
            "part_5": self.part_5,
        }

    def overall_scores(self) -> dict[str, CriterionScore]:
        return {
            "fluency": self.fluency,
            "grammar": self.grammar,
            "vocabulary": self.vocabulary,
            "pronunciation": self.pronunciation,
            "task_fulfilment": self.task_fulfilment,
        }


class IeltsResult(BaseModel):
    """Grader B — IELTS public band descriptors, 0-9 per criterion."""

    fluency_coherence: CriterionScore
    lexical_resource: CriterionScore
    grammatical_range_accuracy: CriterionScore
    pronunciation: CriterionScore
    overall_band: float = Field(description="Mean of the four criteria, to the nearest half band")


class WritingResult(BaseModel):
    """A writing submission graded against the IELTS Writing Task 2 descriptors,
    0-9 per criterion. Reuses CriterionScore/Evidence — same ≥2-cited-indicators
    contract — with the four writing criteria in place of the speaking ones."""

    task_response: CriterionScore
    coherence_cohesion: CriterionScore
    lexical_resource: CriterionScore
    grammatical_range_accuracy: CriterionScore
    overall_band: float = Field(description="Mean of the four criteria, to the nearest half band")

"""The feedback layer stays a fixed bilingual lookup: weakest-first priorities,
English + Vietnamese advice in step, and the strongest criterion named."""

from __future__ import annotations

from app.graders.schemas import CriterionScore, Evidence, IeltsResult
from app.services import feedback
from app.services.writing_pipeline import _ADVICE, _ADVICE_VI


def _score(band: float) -> CriterionScore:
    return CriterionScore(
        score=band,
        confidence=0.9,
        cited_evidence=[
            Evidence(indicator="a", evidence="…"),
            Evidence(indicator="b", evidence="…"),
        ],
    )


def _ielts(fc: float, lr: float, gra: float, p: float) -> IeltsResult:
    return IeltsResult(
        fluency_coherence=_score(fc),
        lexical_resource=_score(lr),
        grammatical_range_accuracy=_score(gra),
        pronunciation=_score(p),
        overall_band=(fc + lr + gra + p) / 4,
    )


def test_priorities_are_weakest_first_with_bilingual_advice():
    built = feedback.build(_ielts(fc=6.0, lr=4.0, gra=5.0, p=7.0))
    assert [p["criterion"] for p in built["priorities"]] == [
        "Lexical Resource",
        "Grammatical Range & Accuracy",
        "Fluency & Coherence",
    ]
    for priority in built["priorities"]:
        assert priority["advice"], "English advice must be present"
        assert priority["advice_vi"], "Vietnamese advice must be present"
    assert built["strongest"] == "Pronunciation"


def test_speaking_advice_tables_stay_in_step():
    assert feedback.ADVICE.keys() == feedback.ADVICE_VI.keys()
    for key in feedback.ADVICE:
        assert len(feedback.ADVICE[key]) == len(feedback.ADVICE_VI[key])


def test_writing_advice_tables_stay_in_step():
    assert _ADVICE.keys() == _ADVICE_VI.keys()
    for key in _ADVICE:
        assert len(_ADVICE[key]) == len(_ADVICE_VI[key])

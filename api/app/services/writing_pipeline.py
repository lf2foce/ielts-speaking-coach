"""Grade one writing submission: measure -> judge -> a slim gate.

The text-only cousin of services/pipeline.py. No audio, no second grader, no
Pathways correlation — so the gate is just the confidence floor (the reusable idea
from holds.py) plus a word-count floor, and feedback is a fixed lookup over the
weakest criteria (mirrors services/feedback.py). The advice below is feedback
phrasing only and never feeds the grade.
"""

from __future__ import annotations

from app.config import (
    GRADER_MODEL,
    MIN_GRADER_CONFIDENCE,
    PROMPT_VERSION,
    WRITING_RUBRIC_VERSION,
)
from app.graders import writing
from app.graders.schemas import CriterionScore, WritingResult
from app.services import text_features

# IELTS Task 2 asks for ~250 words; well under that, the graders can't see enough
# to place a band with confidence, so a short essay is flagged as indicative.
MIN_ESSAY_WORDS = 120

_CRITERIA = (
    "task_response",
    "coherence_cohesion",
    "lexical_resource",
    "grammatical_range_accuracy",
)

_LABELS = {
    "task_response": "Task Response",
    "coherence_cohesion": "Coherence & Cohesion",
    "lexical_resource": "Lexical Resource",
    "grammatical_range_accuracy": "Grammatical Range & Accuracy",
}

# General IELTS Writing improvement advice, keyed to the criterion. Feedback
# language only — the grader never sees this.
_ADVICE: dict[str, list[str]] = {
    "task_response": [
        "Answer every part of the question, and state your position clearly in both the "
        "introduction and the conclusion.",
        "Develop each main idea with a reason and a specific example, rather than listing ideas.",
        "Stay on the question — avoid drifting into related but off-topic points.",
    ],
    "coherence_cohesion": [
        "Give each paragraph one clear central idea, signalled by a topic sentence.",
        "Use a range of linkers (however, in contrast, as a result) instead of repeating and / but / so.",
        "Use referencing (this, such, the former) to join sentences without repeating nouns.",
    ],
    "lexical_resource": [
        "Use precise, topic-specific vocabulary instead of general words.",
        "Watch collocations and word forms (make a decision, economic growth).",
        "Proofread for spelling and word-formation slips.",
    ],
    "grammatical_range_accuracy": [
        "Mix complex structures (relative clauses, conditionals) with simple ones — "
        "don't write only simple sentences.",
        "Check subject-verb agreement, articles, and tense consistency.",
        "Punctuate accurately, especially commas and sentence boundaries.",
    ],
}


# Vietnamese versions of _ADVICE, entry for entry (spec §7: report is bilingual,
# Vietnamese primary for parents; English criterion names kept).
_ADVICE_VI: dict[str, list[str]] = {
    "task_response": [
        "Trả lời đủ mọi vế của đề, và nêu rõ quan điểm ở cả mở bài lẫn kết bài.",
        "Phát triển mỗi ý chính bằng một lý do và một ví dụ cụ thể, thay vì liệt kê ý.",
        "Bám sát câu hỏi — tránh trôi sang những ý liên quan nhưng lạc đề.",
    ],
    "coherence_cohesion": [
        "Mỗi đoạn một ý trung tâm rõ ràng, mở đầu bằng câu chủ đề.",
        "Dùng đa dạng từ nối (however, in contrast, as a result) thay vì lặp lại and / but / so.",
        "Dùng phép quy chiếu (this, such, the former) để nối câu mà không lặp lại danh từ.",
    ],
    "lexical_resource": [
        "Dùng từ vựng chính xác, đúng chủ đề thay vì từ chung chung.",
        "Chú ý collocation và dạng từ (make a decision, economic growth).",
        "Soát lại lỗi chính tả và lỗi biến đổi dạng từ.",
    ],
    "grammatical_range_accuracy": [
        "Trộn cấu trúc phức (mệnh đề quan hệ, câu điều kiện) với câu đơn — "
        "đừng chỉ viết câu đơn.",
        "Kiểm tra hoà hợp chủ ngữ - động từ, mạo từ, và sự nhất quán của thì.",
        "Chấm câu chính xác, nhất là dấu phẩy và ranh giới câu.",
    ],
}

assert _ADVICE.keys() == _ADVICE_VI.keys(), "_ADVICE and _ADVICE_VI must cover the same criteria"


def _criterion(result: WritingResult, key: str) -> CriterionScore:
    return getattr(result, key)


def _evaluate_hold(result: WritingResult, word_count: int) -> tuple[bool, list[str]]:
    reasons: list[str] = []
    for key in _CRITERIA:
        if _criterion(result, key).confidence < MIN_GRADER_CONFIDENCE:
            reasons.append(f"low grader confidence on {_LABELS[key]}")
    if word_count < MIN_ESSAY_WORDS:
        reasons.append(
            f"essay is short ({word_count} words) — a band this brief is indicative only"
        )
    return bool(reasons), reasons


def _build_feedback(result: WritingResult) -> dict:
    bands = {key: _criterion(result, key).score for key in _CRITERIA}
    weakest = sorted(bands.items(), key=lambda kv: kv[1])[:3]
    return {
        "priorities": [
            {
                "criterion": _LABELS[key],
                "band": band,
                "advice": _ADVICE[key],
                "advice_vi": _ADVICE_VI[key],
            }
            for key, band in weakest
        ],
        "strongest": _LABELS[max(bands, key=lambda k: bands[k])],
    }


async def grade_submission(prompt: str, essay_text: str) -> dict:
    features = text_features.extract(essay_text, duration_s=0, speech_s=0).to_dict()
    result = await writing.grade(prompt, essay_text, features)
    held, reasons = _evaluate_hold(result, features["word_count"])
    return {
        "writing": result.model_dump(),
        "feedback": _build_feedback(result),
        "held": held,
        "hold_reasons": reasons,
        "features": features,
        "rubric_version": WRITING_RUBRIC_VERSION,
        "grader_model": GRADER_MODEL,
        "prompt_version": PROMPT_VERSION,
    }

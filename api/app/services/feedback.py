"""Feedback layer (spec §7).

Runs only after scores are final and cannot alter them — the advice is chosen by
looking up the weakest criteria in a fixed table, not by asking a model what it
thinks of the candidate. That separation is the point: feedback phrasing comes
from the British Council infographics, and grading logic never draws on it.
"""

from __future__ import annotations

from app.graders.schemas import IeltsResult

# Advice sourced from the four British Council speaking infographics, keyed to
# the criterion it addresses. Feedback language only — never grading logic.
ADVICE: dict[str, list[str]] = {
    "fluency_coherence": [
        "Practise the expand-and-build habit: answer, then add a reason and an example.",
        'Use signposting phrases — "In my view, there are two main differences…".',
        "Vary your linking words instead of repeating and / but / so.",
        "It's fine to pause to think of ideas. Try to avoid pausing mid-sentence to hunt for words.",
    ],
    "lexical_resource": [
        "Build collocation awareness — learn which words go together (make / do families).",
        'Practise paraphrasing as a skill: "It\'s a kind of…", "It\'s something you use to…".',
        "Grow your synonym range so you aren't reaching for the same word twice.",
    ],
    "grammatical_range_accuracy": [
        "Target these structures: comparatives, conditionals, modals, perfect tenses, "
        "future forms, passives.",
        "Practise complex sentences that carry more than one unit of information.",
    ],
    "pronunciation": [
        "Practise word stress (re-pu-TA-tion, cer-TI-fi-cate, a-SSUMP-tion).",
        "Notice how sentence stress changes meaning.",
        "Practise chunking — group words into meaningful units instead of word-by-word.",
        "Vary your intonation. A monotone delivery reads as memorised.",
    ],
}

CRITERION_LABELS = {
    "fluency_coherence": "Fluency & Coherence",
    "lexical_resource": "Lexical Resource",
    "grammatical_range_accuracy": "Grammatical Range & Accuracy",
    "pronunciation": "Pronunciation",
}

MAX_PRIORITIES = 3  # spec §7: three priorities max


def build(ielts: IeltsResult) -> dict:
    """Pick the weakest criteria and return their advice, worst first."""
    bands = {
        "fluency_coherence": ielts.fluency_coherence.score,
        "lexical_resource": ielts.lexical_resource.score,
        "grammatical_range_accuracy": ielts.grammatical_range_accuracy.score,
        "pronunciation": ielts.pronunciation.score,
    }
    weakest = sorted(bands.items(), key=lambda kv: kv[1])[:MAX_PRIORITIES]

    return {
        "priorities": [
            {
                "criterion": CRITERION_LABELS[key],
                "band": band,
                "advice": ADVICE[key],
            }
            for key, band in weakest
        ],
        "strongest": CRITERION_LABELS[max(bands, key=lambda k: bands[k])],
    }

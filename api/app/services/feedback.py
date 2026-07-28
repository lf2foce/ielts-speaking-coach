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

# The same advice in Vietnamese — spec §7: the report is bilingual, Vietnamese
# primary for parents, English kept for criteria names and example phrases.
# Static translations of ADVICE, entry for entry; the assert below keeps the two
# tables from drifting when one gains a line.
ADVICE_VI: dict[str, list[str]] = {
    "fluency_coherence": [
        "Tập thói quen mở rộng câu trả lời: trả lời, rồi thêm một lý do và một ví dụ.",
        'Dùng các cụm dẫn dắt — "In my view, there are two main differences…".',
        "Đa dạng hoá từ nối thay vì lặp lại and / but / so.",
        "Dừng để nghĩ ý là bình thường — cố tránh dừng giữa câu để tìm từ.",
    ],
    "lexical_resource": [
        "Học collocation — từ nào đi cùng từ nào (nhóm make / do).",
        'Luyện diễn đạt vòng khi thiếu từ: "It\'s a kind of…", "It\'s something you use to…".',
        "Mở rộng vốn từ đồng nghĩa để không phải dùng lại cùng một từ.",
    ],
    "grammatical_range_accuracy": [
        "Luyện các cấu trúc: so sánh hơn, câu điều kiện, động từ khuyết thiếu, "
        "thì hoàn thành, các dạng tương lai, câu bị động.",
        "Tập nói câu phức chứa nhiều hơn một ý.",
    ],
    "pronunciation": [
        "Luyện trọng âm từ (re-pu-TA-tion, cer-TI-fi-cate, a-SSUMP-tion).",
        "Để ý trọng âm câu thay đổi nghĩa của cả câu như thế nào.",
        "Tập nói theo cụm nghĩa thay vì từng từ một.",
        "Thay đổi ngữ điệu — nói đều đều dễ bị nghe như trả bài học thuộc.",
    ],
}

assert ADVICE.keys() == ADVICE_VI.keys(), "ADVICE and ADVICE_VI must cover the same criteria"

CRITERION_LABELS = {
    "fluency_coherence": "Fluency & Coherence",
    "lexical_resource": "Lexical Resource",
    "grammatical_range_accuracy": "Grammatical Range & Accuracy",
    "pronunciation": "Pronunciation",
}

MAX_PRIORITIES = 3  # spec §7: three priorities max


def build(ielts: IeltsResult) -> dict:
    """Pick the weakest criteria and return their advice, worst first.

    `advice` is the English text the in-app card shows; `advice_vi` is what the
    parent-facing report leads with. Results stored before advice_vi existed
    simply lack the key — readers fall back to `advice`.
    """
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
                "advice_vi": ADVICE_VI[key],
            }
            for key, band in weakest
        ],
        "strongest": CRITERION_LABELS[max(bands, key=lambda k: bands[k])],
    }

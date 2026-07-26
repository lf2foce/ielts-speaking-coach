"""Deterministic text measurements over a transcript.

Spec §2.2-§2.4: fluency rates, lexical variety and filler counts are computed
in code so the graders are held to the same numbers every run. The judgements
those numbers support (was the hesitation word-search or idea-planning? is the
vocabulary precise?) stay with the graders.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import asdict, dataclass
from itertools import pairwise

# Spec §2.2 filler ratio. Kept explicit rather than clever: a hand-checkable
# list beats a regex nobody can audit when a score is challenged.
FILLERS = {
    "um", "uh", "erm", "er", "ah", "hmm", "mmm",
    "like", "yeah", "okay", "so", "well", "actually", "basically",
}

# Spec §2.2 — false starts and functionless repetition. Immediate word
# repetition ("I I went") is the reliably detectable case; the rest is left to
# the grader, which sees the full transcript.
_WORD_RE = re.compile(r"[a-z']+")


@dataclass
class TextFeatures:
    word_count: int
    unique_word_count: int

    # Spec §2.3 — length-corrected so a long Part 5 answer isn't punished
    # against a short Part 1 one. Raw TTR falls as a text grows, so the
    # root-based correction is what makes the two comparable.
    type_token_ratio: float
    corrected_type_token_ratio: float

    filler_count: int
    filler_ratio_per_100: float

    immediate_repetition_count: int

    # Spec §2.2 — rates need the audio's timings, so they're filled in by the
    # caller that also holds the AudioFeatures.
    speech_rate_wpm: float = 0.0
    articulation_rate_wpm: float = 0.0

    most_common_words: list[tuple[str, int]] | None = None

    def to_dict(self) -> dict:
        return asdict(self)


def _words(transcript: str) -> list[str]:
    return _WORD_RE.findall(transcript.lower())


def _immediate_repetitions(words: list[str]) -> int:
    return sum(1 for a, b in pairwise(words) if a == b)


def extract(transcript: str, *, duration_s: float, speech_s: float) -> TextFeatures:
    """Measure one part's transcript. Rates need the part's audio timings:
    `duration_s` is wall clock, `speech_s` excludes pauses — the difference
    between speech rate and articulation rate (spec §2.2)."""
    words = _words(transcript)
    word_count = len(words)
    counts = Counter(words)
    unique = len(counts)

    filler_count = sum(counts[f] for f in FILLERS if f in counts)

    type_token = unique / word_count if word_count else 0.0
    # Guiraud's index: types / sqrt(tokens). Flat across text lengths, unlike
    # raw TTR, which is why the spec asks for a length-corrected figure.
    corrected = unique / (word_count**0.5) if word_count else 0.0

    return TextFeatures(
        word_count=word_count,
        unique_word_count=unique,
        type_token_ratio=round(type_token, 3),
        corrected_type_token_ratio=round(corrected, 2),
        filler_count=filler_count,
        filler_ratio_per_100=round(filler_count / word_count * 100, 1) if word_count else 0.0,
        immediate_repetition_count=_immediate_repetitions(words),
        speech_rate_wpm=round(word_count / duration_s * 60, 1) if duration_s else 0.0,
        articulation_rate_wpm=round(word_count / speech_s * 60, 1) if speech_s else 0.0,
        most_common_words=counts.most_common(10),
    )

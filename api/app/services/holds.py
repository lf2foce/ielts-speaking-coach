"""Consistency gate (spec §1) and hold triggers (spec §6).

This module decides whether a result is released or queued for a human. It is
deliberately the only place that decision is made, and it is deliberately
conservative: holding a result costs a reviewer's time, while releasing a wrong
placement costs the student.
"""

from __future__ import annotations

from dataclasses import dataclass

from app.config import (
    MAX_CLIPPING_RATIO,
    MIN_GRADER_CONFIDENCE,
    MIN_PART_SPEECH_SECONDS,
    MIN_SNR_DB,
)
from app.graders.schemas import IeltsResult, PathwaysResult

# The five scored parts. The warm-up is deliberately absent — it is the mic
# check and is not scored.
EXPECTED_PARTS = {"part_1", "part_2", "part_3", "part_4", "part_5"}

# Spec §1 — Nat Geo course-level correlation. Each Pathways level maps to the
# IELTS band range it may legitimately co-occur with; landing outside that pair
# means the two graders disagree about the candidate, and a human decides.
COMPATIBLE_ZONES: dict[str, tuple[float, float]] = {
    "Level 4": (7.0, 9.0),
    "Level 3": (5.5, 6.5),
    "Level 2": (4.5, 6.0),
    "Level 1": (0.0, 5.5),
    "Foundations": (0.0, 5.0),
}


@dataclass
class HoldDecision:
    held: bool
    reasons: list[str]


def _level_zone(level: str) -> tuple[float, float] | None:
    for name, zone in COMPATIBLE_ZONES.items():
        if name.lower() in level.lower():
            return zone
    return None


def _check_consistency(pathways: PathwaysResult, ielts: IeltsResult, reasons: list[str]) -> None:
    zone = _level_zone(pathways.level)
    if zone is None:
        reasons.append(f"Pathways level '{pathways.level}' is not in the correlation table")
        return

    low, high = zone
    if not (low <= ielts.overall_band <= high):
        reasons.append(
            f"Graders disagree: Pathways {pathways.level} expects IELTS {low}-{high}, "
            f"but Grader B gave {ielts.overall_band}"
        )


def _check_confidence(pathways: PathwaysResult, ielts: IeltsResult, reasons: list[str]) -> None:
    scored = [
        *((f"Pathways {k}", v) for k, v in pathways.part_scores().items()),
        *((f"Pathways {k}", v) for k, v in pathways.overall_scores().items()),
        ("IELTS fluency & coherence", ielts.fluency_coherence),
        ("IELTS lexical resource", ielts.lexical_resource),
        ("IELTS grammatical range & accuracy", ielts.grammatical_range_accuracy),
        ("IELTS pronunciation", ielts.pronunciation),
    ]
    for name, criterion in scored:
        if criterion.confidence < MIN_GRADER_CONFIDENCE:
            reasons.append(
                f"Low grader confidence on {name}: {criterion.confidence} "
                f"(floor {MIN_GRADER_CONFIDENCE})"
            )


def _check_completeness(parts: list[dict], reasons: list[str]) -> None:
    """Spec §6 — missing audio holds the result.

    A part can go missing when its upload fails mid-test. The graders would
    happily score the four parts they were given and return a confident number,
    so the absence has to be caught here rather than inferred from the score.
    """
    present = {p["part_id"] for p in parts}
    missing = sorted(EXPECTED_PARTS - present)
    if missing:
        reasons.append(
            f"Missing audio for {', '.join(missing)} — the test was scored on an "
            f"incomplete recording."
        )


def _check_audio(parts: list[dict], reasons: list[str]) -> None:
    for part in parts:
        audio = part["audio_features"]
        part_id = part["part_id"]

        if audio["speech_s"] < MIN_PART_SPEECH_SECONDS:
            reasons.append(
                f"{part_id}: only {audio['speech_s']}s of speech "
                f"(floor {MIN_PART_SPEECH_SECONDS}s)"
            )
        if audio["snr_db"] < MIN_SNR_DB:
            reasons.append(f"{part_id}: SNR {audio['snr_db']} dB below floor {MIN_SNR_DB} dB")
        if audio["clipping_ratio"] > MAX_CLIPPING_RATIO:
            reasons.append(
                f"{part_id}: clipping {audio['clipping_ratio']} above {MAX_CLIPPING_RATIO}"
            )
        if not part.get("transcript"):
            reasons.append(f"{part_id}: no transcript — missing or unintelligible audio")


def _check_pronunciation_engine(parts: list[dict], reasons: list[str]) -> None:
    """Spec §4.4's divergence rule can't run without an acoustic engine.

    That rule exists to stop a vendor engine from mistaking a Vietnamese accent
    for poor pronunciation. With no engine to cross-check, the LLM's by-ear read
    is the only pronunciation signal there is — so it cannot be allowed to
    release a score on its own.
    """
    if any(not p.get("pronunciation", {}).get("phoneme_scores_available", False) for p in parts):
        reasons.append(
            "No acoustic pronunciation engine configured — the pronunciation band rests on an "
            "LLM listening by ear, with no phoneme or prosody measurement to cross-check it. "
            "A human must confirm the pronunciation score before release."
        )


def evaluate(
    *, parts: list[dict], pathways: PathwaysResult, ielts: IeltsResult
) -> HoldDecision:
    reasons: list[str] = []
    _check_completeness(parts, reasons)
    _check_consistency(pathways, ielts, reasons)
    _check_confidence(pathways, ielts, reasons)
    _check_audio(parts, reasons)
    _check_pronunciation_engine(parts, reasons)
    return HoldDecision(held=bool(reasons), reasons=reasons)

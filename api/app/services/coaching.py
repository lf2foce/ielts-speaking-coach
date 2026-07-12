"""The review at the end of a practice conversation.

Coaching, not scoring. No band, no level, no placement — the learner talked
about whatever they liked, and a conversation that never asked them to imagine a
hypothetical cannot fairly conclude they can't form one. Handing out a band here
would be a number with no evidence under it.

What it *can* do honestly is point at what actually happened: the words they got
wrong, the sounds a listener struggled with, how much of the talking they did.
So the same rule as the graders applies — the numbers are measured in code, and
the model may interpret them but never invent them.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path

from google.genai import types
from pydantic import BaseModel, Field

from app.config import GRADER_MODEL, GRADER_TEMPERATURE
from app.services import audio_features, text_features
from app.services.gemini import _audio_part, client

logger = logging.getLogger(__name__)


class PronunciationNote(BaseModel):
    word: str = Field(description="The word or sound, as the learner said it")
    heard_as: str = Field(description="What a listener is likely to hear instead")
    tip: str = Field(description="One concrete thing to try, in plain language")


class WordChoiceNote(BaseModel):
    said: str = Field(description="The phrase the learner used, quoted")
    better: str = Field(description="A more natural way to say it")
    why: str = Field(description="Why it lands better — one short sentence")


class GrammarNote(BaseModel):
    said: str = Field(description="The phrase as spoken, quoted from the transcript")
    correction: str = Field(description="The corrected phrase")
    pattern: str = Field(description="The pattern behind it, so it transfers")


class Coaching(BaseModel):
    """Written to the learner, not about them."""

    summary: str = Field(
        description="Two or three sentences on how the conversation went. Warm, specific, honest."
    )
    strengths: list[str] = Field(description="What they genuinely did well. Be specific.")
    pronunciation: list[PronunciationNote]
    word_choice: list[WordChoiceNote]
    grammar: list[GrammarNote]
    fluency_note: str = Field(
        description="What the pace and pausing suggest, read from the measured numbers"
    )
    work_on_next: list[str] = Field(
        max_length=3, description="At most three things, most useful first"
    )


SYSTEM_PROMPT = """\
You are an English speaking coach reviewing a practice conversation. You are
listening to the learner's audio and reading a verbatim transcript of it.

This is COACHING, not assessment. Do not award a band, a level, or a score, and
do not imply one. The learner chose what to talk about, so the conversation may
simply never have called for a tense or structure — their absence is not
evidence of weakness, and you must not treat it as such.

RULES:

1. QUOTE, DON'T GENERALISE. Every correction cites what they actually said. "You
   made article errors" helps nobody; «you said "I go to the school", and it's
   "I go to school"» is something they can hold on to.

2. NEVER CONTRADICT THE MEASUREMENTS. The speech rate, pause counts and filler
   counts below were measured from the audio in code. Interpret them; do not
   dispute them. If the numbers say there were no long pauses, do not write that
   they hesitated a lot.

3. ACCENT IS NOT AN ERROR. Flag a pronunciation point only when it would cost a
   listener understanding — a word that lands as a different word, a stress
   pattern that obscures meaning. A recognisable accent is not a fault, and a
   learner told to "sound more native" learns nothing and loses heart.

4. BE HONEST, AND BE KIND. Do not invent mistakes to look thorough — if they
   spoke well, say so and keep the list short. Do not soften a real error into
   uselessness either. Praise that isn't earned is worth nothing to them.

5. WRITE TO THEM, NOT ABOUT THEM. Second person, plain language, no jargon.

6. THREE PRIORITIES AT MOST. A list of fifteen things gets nothing fixed.
"""


async def review(audio_path: Path, transcript: str) -> tuple[dict, dict]:
    """Measure the conversation, then have Gemini coach against those numbers.

    Returns the computed features and the coaching, so the feedback can always be
    traced back to what was actually measured.
    """
    audio = audio_features.extract(audio_path)
    text = text_features.extract(
        transcript, duration_s=audio.duration_s, speech_s=audio.speech_s
    )

    features = {
        "speaking_time_s": audio.speech_s,
        "total_time_s": audio.duration_s,
        "word_count": text.word_count,
        "speech_rate_wpm": text.speech_rate_wpm,
        "articulation_rate_wpm": text.articulation_rate_wpm,
        "pause_count": audio.pause_count,
        "longest_pause_s": audio.longest_pause_s,
        "filler_count": text.filler_count,
        "filler_ratio_per_100": text.filler_ratio_per_100,
        "unique_words": text.unique_word_count,
        "repetitions": text.immediate_repetition_count,
    }

    evidence = f"""\
TRANSCRIPT (verbatim — fillers and false starts left in on purpose):
{transcript or "[no speech recorded]"}

MEASURED IN CODE (interpret these; never contradict them):
- they spoke for {features["speaking_time_s"]}s of a {features["total_time_s"]}s conversation
- {features["word_count"]} words, {features["unique_words"]} of them different
- speech rate {features["speech_rate_wpm"]} wpm (pauses included)
- articulation rate {features["articulation_rate_wpm"]} wpm (pauses excluded)
- pauses of 0.5s or longer: {features["pause_count"]} (longest {features["longest_pause_s"]}s)
- fillers: {features["filler_count"]} ({features["filler_ratio_per_100"]} per 100 words)
- immediately repeated words: {features["repetitions"]}

Listen to the audio for pronunciation. Read the transcript for word choice and
grammar. Quote what they actually said.
"""

    response = await client().aio.models.generate_content(
        model=GRADER_MODEL,
        contents=[await _audio_part(audio_path), evidence],
        config=types.GenerateContentConfig(
            system_instruction=SYSTEM_PROMPT,
            temperature=GRADER_TEMPERATURE,
            response_mime_type="application/json",
            response_schema=Coaching,
        ),
    )

    coaching = Coaching.model_validate(json.loads(response.text or "{}"))
    return features, coaching.model_dump()

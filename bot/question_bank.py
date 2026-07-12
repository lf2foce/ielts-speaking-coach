"""Placeholder content for the TOTAL Speaking Placement test.

Loads the same ``web/src/content/question-bank.json`` the Next.js app reads
(it has to live under ``web/`` — Next's bundler won't import JSON from
outside its project root), so the bot and the web app never drift apart.
Swap the JSON's content for the real Senior question bank (with real
Set/Prompt rotation keyed to test date) when it's ready — nothing here needs
to change to pick that up.
"""

import json
from pathlib import Path

_BANK_PATH = (
    Path(__file__).resolve().parent.parent / "web" / "src" / "content" / "question-bank.json"
)
_bank = json.loads(_BANK_PATH.read_text())

WARMUP_QUESTIONS: list[str] = _bank["warmupQuestions"]
ICEBREAKER_SETS: list[list[str]] = _bank["icebreakerSets"]
SURPRISE_ME_PROMPTS: list[str] = _bank["surpriseMePrompts"]
CARD_TOPICS: dict[str, str] = {card["label"]: card["prompt"] for card in _bank["cardTopics"]}
DISCUSSION_TOPIC: dict = _bank["discussionTopic"]
LUCKY_DRAW_CARDS: list[dict] = _bank["luckyDrawCards"]

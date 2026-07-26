"""A dead-simple in-memory rate limiter for the one endpoint that spends money.

`/voice-token` mints a billable Gemini token, and guests (deliberately) don't log
in — so this is the blunt guardrail that stops a single client, guest or not, from
minting tokens in a loop. A real placement test spends ~1-2 tokens, so the ceiling
is generous for a person and only bites a script.

It is **per-instance** — not shared across processes. At the current scale FastAPI
Cloud runs ~one instance and scales to zero when idle, so that's enough; a
DB/Redis-backed limiter is the scale-up path (see the plan's §5).
"""

from __future__ import annotations

import time
from collections import defaultdict, deque

WINDOW_SECONDS = 3600
MAX_PER_WINDOW = 30

_hits: dict[str, deque[float]] = defaultdict(deque)


def allow(
    key: str,
    *,
    max_per_window: int = MAX_PER_WINDOW,
    window_seconds: int = WINDOW_SECONDS,
) -> bool:
    """Record a hit for `key` and report whether it's within the window's ceiling."""
    now = time.monotonic()
    cutoff = now - window_seconds
    hits = _hits[key]
    while hits and hits[0] < cutoff:
        hits.popleft()
    if len(hits) >= max_per_window:
        return False
    hits.append(now)
    return True

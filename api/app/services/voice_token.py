"""Ephemeral tokens for the browser's direct line to Gemini Live.

The live conversations (Part 2, practice) run browser ↔ Gemini over a WebSocket,
with no audio passing through this server. That is what keeps the service plain
HTTP — deployable anywhere, horizontally scalable, no UDP, no long-lived
connections. See docs/ARCHITECTURE.md §2.

It also means the browser needs credentials, and the real API key can never go
there — a key in client JavaScript is a key on the internet. So the browser asks
here for a token that is single-use and expires in a minute; the key itself never
leaves the server.
"""

from __future__ import annotations

import asyncio
import logging
import warnings
from datetime import datetime, timedelta, timezone

from google import genai
from google.genai import types

from app.config import GOOGLE_API_KEY, LIVE_MODEL

logger = logging.getLogger(__name__)

# Long enough for the browser to open its socket, short enough that a leaked
# token is worthless. One use, then it's spent.
TOKEN_TTL_SECONDS = 60
SESSION_TTL_SECONDS = 1800


def _create_token() -> types.AuthToken:
    # The Live API lives under v1alpha, and token minting is only exposed there.
    client = genai.Client(
        api_key=GOOGLE_API_KEY,
        http_options=types.HttpOptions(api_version="v1alpha"),
    )

    now = datetime.now(timezone.utc)
    with warnings.catch_warnings():
        # The SDK warns that token creation is experimental. It is the only way
        # to let a browser talk to Gemini without handing it the real key, so the
        # warning is noted and accepted rather than printed on every call.
        warnings.filterwarnings("ignore", category=Warning)
        return client.auth_tokens.create(
            config={
                "uses": 1,
                "expire_time": now + timedelta(seconds=TOKEN_TTL_SECONDS),
                "new_session_expire_time": now + timedelta(seconds=SESSION_TTL_SECONDS),
                "http_options": {"api_version": "v1alpha"},
            }
        )


async def mint() -> dict:
    """Mint a token for one browser session.

    The SDK's token call is synchronous, so it goes to a thread rather than
    stalling the event loop for every other request in flight.
    """
    if not GOOGLE_API_KEY:
        raise RuntimeError("GOOGLE_API_KEY is not set")

    token = await asyncio.to_thread(_create_token)
    return {"token": token.name, "model": LIVE_MODEL}

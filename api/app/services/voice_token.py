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

# These two are easy to mistake for each other, and getting them the wrong way
# round breaks the app in both directions at once — so, plainly:
#
#   NEW_SESSION_WINDOW — how long the token can be used to OPEN a conversation.
#       Kept short: a token that leaks is worthless a minute later. This is the
#       security-relevant one.
#
#   SESSION_LIFETIME — how long a conversation, once open, may keep talking.
#       This is the length of the call. Set it to 60s (mistaking it for the
#       window above) and every conversation dies mid-sentence at 0:58.
#
# Note: Gemini drops the socket every ~10 minutes unless the client implements
# session resumption. It isn't implemented here — a practice conversation that
# long simply ends, and the learner still gets their feedback, because the
# recording is made in the browser and doesn't depend on the socket.
NEW_SESSION_WINDOW_SECONDS = 60
SESSION_LIFETIME_SECONDS = 30 * 60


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
                "expire_time": now + timedelta(seconds=SESSION_LIFETIME_SECONDS),
                "new_session_expire_time": now
                + timedelta(seconds=NEW_SESSION_WINDOW_SECONDS),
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

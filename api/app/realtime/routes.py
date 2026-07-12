"""WebRTC signalling for the Part 2 examiner.

Pipecat's dev runner mounts these routes itself, but that runner owns the whole
process — it wants to *be* the app. Here the scoring API is the app, so the two
endpoints it needs (the offer, and the ICE trickle patch) are mounted onto it
directly. That is what keeps this a single service: one FastAPI app answers both
"score this session" and the WebRTC handshake for the live part.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.request_handler import (
    IceCandidate,
    SmallWebRTCPatchRequest,
    SmallWebRTCRequest,
    SmallWebRTCRequestHandler,
)

from app.realtime.part2_bot import run_part2_bot
from app.realtime.practice_bot import run_practice_bot
from app.services import storage

logger = logging.getLogger(__name__)

router = APIRouter()

_handler = SmallWebRTCRequestHandler()


@router.post("/part2/offer")
async def part2_offer(
    request: SmallWebRTCRequest,
    background_tasks: BackgroundTasks,
    session_id: str = Query(..., description="The test session this call belongs to"),
    claim: str = Query(..., description="The claim the examiner will be questioned about"),
) -> dict:
    """Start a Part 2 conversation and answer the browser's WebRTC offer.

    The session and the claim arrive as query parameters rather than in the
    body: the JS client builds the offer body itself (`sdp`, `type`, `pc_id`,
    `restart_pc`) and offers no hook to add fields to it, so the URL is the one
    channel that reliably carries our own context through the handshake.
    """
    if not storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")

    async def on_connection(connection: SmallWebRTCConnection) -> None:
        # The bot runs for the length of the call, so it must not block the
        # handshake — the browser is still waiting on its SDP answer.
        background_tasks.add_task(run_part2_bot, connection, session_id=session_id, claim=claim)

    return await _handler.handle_web_request(
        request=request, webrtc_connection_callback=on_connection
    )


@router.post("/practice/offer")
async def practice_offer(
    request: SmallWebRTCRequest,
    background_tasks: BackgroundTasks,
    session_id: str = Query(..., description="The practice session this call belongs to"),
) -> dict:
    """Start a free practice conversation and answer the browser's WebRTC offer."""
    if not storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")

    async def on_connection(connection: SmallWebRTCConnection) -> None:
        background_tasks.add_task(run_practice_bot, connection, session_id=session_id)

    return await _handler.handle_web_request(
        request=request, webrtc_connection_callback=on_connection
    )


async def _handle_ice(request: Request) -> dict:
    """Trickled ICE candidates from the browser.

    Takes the raw body rather than the typed model. The browser's final
    end-of-candidates signal carries a null `sdp_mid` / `sdp_mline_index`, which
    the strict dataclass rejects with a 422 — killing ICE trickle and leaving the
    connection to limp along on whatever candidates happened to arrive first.
    """
    body = await request.json()
    pc_id = body.get("pc_id")
    if not pc_id:
        raise HTTPException(400, "pc_id is required")

    candidates = [
        IceCandidate(
            candidate=c.get("candidate", ""),
            sdp_mid=c.get("sdp_mid") or "",
            sdp_mline_index=c.get("sdp_mline_index") or 0,
        )
        for c in body.get("candidates", [])
    ]

    await _handler.handle_patch_request(
        SmallWebRTCPatchRequest(pc_id=pc_id, candidates=candidates)
    )
    return {"status": "success"}


# Both calls trickle ICE the same way; the transport patches whichever URL it
# opened, so both are mounted.
@router.patch("/part2/offer")
async def part2_ice_candidate(request: Request) -> dict:
    return await _handle_ice(request)


@router.patch("/practice/offer")
async def practice_ice_candidate(request: Request) -> dict:
    return await _handle_ice(request)


async def close_connections() -> None:
    """Tear down any live peer connections on shutdown."""
    await _handler.close()

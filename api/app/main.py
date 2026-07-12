"""TOTAL Speaking Placement — one service, two jobs.

**Scoring.** Each part's audio arrives as the candidate finishes it; the whole
session is then scored against the dual-grader spec in
`docs/TOTAL_Speaking_Marking_Guidelines_Spec_v1.md`.

**The Part 2 examiner.** One part of the test is a conversation rather than a
recording — the candidate asks the examiner questions — so this app also answers
the WebRTC handshake for a live Gemini Live bot (`app/realtime/`). Keeping it
here is why there is one backend to deploy rather than two.

Run with::
    uv run uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.config import SCORING_TIMEOUT_SECONDS
from app.realtime import routes as realtime_routes
from app.services import coaching as coaching_service
from app.services import gemini, pipeline, storage

# Without this the app's own INFO lines are swallowed (the root logger defaults
# to WARNING), leaving only pipecat's loguru output — so a bot that silently
# fails to store its recording looks like a bot that did nothing at all.
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    storage.init()
    yield
    # Peer connections outlive the request that created them, so they have to be
    # closed explicitly or they leak on shutdown.
    await realtime_routes.close_connections()


app = FastAPI(title="TOTAL Speaking Placement API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3010"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(realtime_routes.router)


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    """Turn an unhandled error into a response the CORS middleware can decorate.

    Without this, Starlette's error middleware answers before CORS runs, so the
    browser sees a header-less 500 and reports it as a CORS failure — which
    sends you hunting for a CORS bug that isn't there instead of the real one.
    """
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse({"detail": f"{type(exc).__name__}: {exc}"}, status_code=500)


class CandidateIn(BaseModel):
    full_name: str
    email: str
    program: str
    location: str


class SessionOut(BaseModel):
    session_id: str


@app.post("/sessions", response_model=SessionOut)
def create_session(candidate: CandidateIn) -> SessionOut:
    session_id = uuid.uuid4().hex
    storage.create_session(session_id, candidate.model_dump(), mode="placement")
    return SessionOut(session_id=session_id)


@app.post("/practice/sessions", response_model=SessionOut)
def create_practice_session() -> SessionOut:
    """Start a practice conversation.

    No candidate details: practice places nobody, so there is no reason to hold a
    name and email against the recording.
    """
    session_id = uuid.uuid4().hex
    storage.create_session(session_id, {}, mode="practice")
    return SessionOut(session_id=session_id)


# The browser asks for the review the moment it hangs up, but the recording is
# flushed on the server *as* the call tears down — so for a beat there is nothing
# to review yet. Wait for it rather than telling the learner their conversation
# vanished.
RECORDING_WAIT_SECONDS = 15
RECORDING_POLL_SECONDS = 0.5


async def _await_recording(session_id: str, part_id: str) -> dict | None:
    deadline = asyncio.get_running_loop().time() + RECORDING_WAIT_SECONDS
    while True:
        part = next(
            (p for p in storage.list_parts(session_id) if p["part_id"] == part_id), None
        )
        if part is not None:
            return part
        if asyncio.get_running_loop().time() >= deadline:
            return None
        await asyncio.sleep(RECORDING_POLL_SECONDS)


@app.post("/practice/{session_id}/review")
async def review_practice(session_id: str) -> dict:
    """Review a finished practice conversation: transcribe it, measure it, coach.

    Deliberately not a score. See `app/services/coaching.py`.
    """
    if not storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")

    conversation = await _await_recording(session_id, "conversation")
    if conversation is None:
        raise HTTPException(400, "Nothing was recorded in this conversation")

    audio_path = Path(conversation["audio_path"])
    try:
        async with asyncio.timeout(SCORING_TIMEOUT_SECONDS):
            transcript = await gemini.transcribe(audio_path)
            features, coaching = await coaching_service.review(audio_path, transcript)
    except TimeoutError as exc:
        raise HTTPException(504, "The review took too long. Your recording is saved.") from exc
    except Exception as exc:
        logger.exception("Practice review failed for session %s", session_id)
        raise HTTPException(502, "We couldn't review this conversation.") from exc

    storage.save_review(
        session_id, transcript=transcript, features=features, coaching=coaching
    )
    return {"transcript": transcript, "features": features, "coaching": coaching}


@app.get("/practice/{session_id}/review")
def get_practice_review(session_id: str) -> dict:
    review = storage.get_review(session_id)
    if review is None:
        raise HTTPException(404, "No review for this session yet")
    return review


@app.post("/sessions/{session_id}/parts/{part_id}")
async def upload_part(
    session_id: str,
    part_id: str,
    prompt: str = Form(...),
    audio: list[UploadFile] = File(...),
) -> dict:
    """Store one part's recording, uploaded as soon as the candidate finishes
    that part — so a connection drop late in the test doesn't cost the parts
    already recorded.

    A part can arrive as several clips (Part 1 is four questions); they are
    joined into the single continuous turn the rubric scores.
    """
    if not storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")

    chunks = [data for f in audio if (data := await f.read())]
    if not chunks:
        raise HTTPException(400, "Empty audio upload")

    try:
        storage.save_part_audio(session_id, part_id, prompt, chunks)
    except storage.NoDecodableAudio as exc:
        # The part is simply lost — say so, rather than 500-ing. It shows up as
        # missing audio at scoring time, which holds the result for a human.
        raise HTTPException(422, f"No usable audio in {part_id}: {exc}") from exc

    return {"stored": part_id, "clips": len(chunks), "bytes": sum(len(c) for c in chunks)}


@app.post("/sessions/{session_id}/score")
async def score(session_id: str) -> dict:
    if not storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")
    try:
        return await pipeline.score_session(session_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        # The candidate's audio is already stored, so a failure here costs a
        # rescore, not the sitting. Say so plainly rather than leaving the
        # client waiting on a request that will never return.
        logger.exception("Scoring failed for session %s", session_id)
        raise HTTPException(
            502,
            "Scoring failed. The recordings are saved, so the test can be scored again "
            "without the candidate repeating it.",
        ) from exc


@app.get("/sessions/{session_id}/result")
def get_result(session_id: str) -> dict:
    result = storage.get_result(session_id)
    if result is None:
        raise HTTPException(404, "No result for this session yet")
    return result


@app.get("/review-queue")
def review_queue() -> list[dict]:
    """Sessions held for a human (spec §6)."""
    return storage.list_held()

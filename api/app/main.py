"""TOTAL Speaking Placement — scoring service.

Collects each part's audio as the candidate finishes it, then scores the whole
session against the dual-grader spec in
`docs/TOTAL_Speaking_Marking_Guidelines_Spec_v1.md`.

Run with::
    uv run uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import logging
import uuid

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.services import pipeline, storage

logger = logging.getLogger(__name__)

app = FastAPI(title="TOTAL Speaking Placement API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://localhost:3010"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def unhandled_error(request: Request, exc: Exception) -> JSONResponse:
    """Turn an unhandled error into a response the CORS middleware can decorate.

    Without this, Starlette's error middleware answers before CORS runs, so the
    browser sees a header-less 500 and reports it as a CORS failure — which
    sends you hunting for a CORS bug that isn't there instead of the real one.
    """
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse({"detail": f"{type(exc).__name__}: {exc}"}, status_code=500)


@app.on_event("startup")
def startup() -> None:
    storage.init()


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
    storage.create_session(session_id, candidate.model_dump())
    return SessionOut(session_id=session_id)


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

"""TOTAL Speaking Placement — the API.

Plain HTTP, and deliberately so. The live conversations (Part 2's examiner, the
practice partner) run browser ↔ Gemini Live over a WebSocket; this service only
mints the short-lived token that lets the browser open that line, and receives
the recording afterwards. No audio streams through here.

That is what keeps the service deployable anywhere — no UDP, no long-lived
connections, no single-instance requirement. The server-side WebRTC version is
kept, unplugged, in `app/_parked_pipecat/`, along with the five things that would
justify plugging it back in.

Run with::
    uv run uvicorn app.main:app --reload --port 8000
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from app.config import (
    ALLOWED_ORIGINS,
    BLOB_READ_WRITE_TOKEN,
    CLERK_ISSUER,
    DATABASE_URL,
    GOOGLE_API_KEY,
    SCORING_TIMEOUT_SECONDS,
)
from app.services import coaching as coaching_service
from app.services import document_text, gemini, pipeline, rate_limit, storage, writing_pipeline
from app.services import voice_token as voice_token_service
from app.services.identity import (
    Identity,
    ManagerIdentity,
    RequiredIdentity,
    SignedInIdentity,
    TeacherIdentity,
)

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
    _warn_about_misconfiguration()
    yield


def _warn_about_misconfiguration() -> None:
    """Shout on startup about the things that otherwise fail silently later.

    Each of these deploys fine and then breaks on the first real request, at
    which point the browser reports something misleading — a missing origin
    surfaces as a CORS error that isn't one.
    """
    if not GOOGLE_API_KEY:
        logger.error("GOOGLE_API_KEY is not set. Nothing can be transcribed or scored.")

    if not DATABASE_URL:
        logger.error("DATABASE_URL is not set. There is nowhere to store a session or score.")

    if not BLOB_READ_WRITE_TOKEN:
        logger.error("BLOB_READ_WRITE_TOKEN is not set. There is nowhere to store audio.")

    if all("localhost" in origin for origin in ALLOWED_ORIGINS):
        logger.warning(
            "ALLOWED_ORIGINS is still only localhost (%s). A deployed web app will "
            "be blocked, and the browser will call it a CORS error.",
            ", ".join(ALLOWED_ORIGINS),
        )

    if not CLERK_ISSUER:
        logger.warning(
            "CLERK_ISSUER is not set. JWT verification is OFF, so no one can sign in "
            "— every caller is treated as a guest."
        )


app = FastAPI(title="TOTAL Speaking Placement API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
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


@app.get("/health")
def health() -> dict:
    """Readiness, and an honest one — it reports the things that make the app
    useless rather than just that the process is up."""
    return {
        "ok": True,
        "google_api_key": bool(GOOGLE_API_KEY),
        "database": bool(DATABASE_URL),
        "blob": bool(BLOB_READ_WRITE_TOKEN),
        "clerk": bool(CLERK_ISSUER),
        "allowed_origins": ALLOWED_ORIGINS,
    }


class CandidateIn(BaseModel):
    full_name: str
    email: str
    program: str
    location: str


class SessionOut(BaseModel):
    session_id: str


class ClaimIn(BaseModel):
    guest_id: str


class RoleIn(BaseModel):
    role: str


# Roles a manager may assign. 'owner' is the personal-tenant self-role and isn't
# handed out here; a centre tops out at 'manager'.
ASSIGNABLE_ROLES = ("student", "teacher", "manager")


@app.post("/sessions", response_model=SessionOut)
def create_session(candidate: CandidateIn, identity: RequiredIdentity) -> SessionOut:
    session_id = uuid.uuid4().hex
    storage.create_session(
        session_id,
        candidate.model_dump(),
        mode="placement",
        principal_id=identity.principal_id,
        tenant_id=identity.tenant_id,
    )
    return SessionOut(session_id=session_id)


@app.get("/history")
def history(identity: RequiredIdentity) -> list[dict]:
    """A principal's past sessions with their outcomes, newest first.

    The principal is the signed-in user (from the verified JWT) or the guest (from
    X-Guest-Id); the read is scoped to their tenant (IDENTITY doc §6).
    """
    return storage.list_history(identity.principal_id, identity.tenant_id)


@app.post("/claim")
def claim(body: ClaimIn, identity: SignedInIdentity) -> dict:
    """Merge a guest's sessions into the signed-in account — the "sign in and keep
    what you did as a guest" step.

    Only ids of the guest_<uuid> shape are accepted, so a signed-in caller can
    never point this at another principal's real (uuid) sessions and steal them.
    """
    if not body.guest_id.startswith("guest_"):
        raise HTTPException(400, "Only a guest id can be claimed.")
    moved = storage.claim_guest_sessions(body.guest_id, identity.principal_id, identity.tenant_id)
    return {"claimed": moved}


def _client_ip(request: Request) -> str:
    """The caller's IP for rate-limiting. Behind FastAPI Cloud's proxy the real
    client is the first hop in X-Forwarded-For, not request.client."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def _require_can_read(session_id: str, identity: Identity) -> None:
    """Who may read a session's result/review: its owner, or a teacher/manager of
    the tenant that owns it (IDENTITY doc §6). A guest is only ever an owner."""
    info = storage.session_identity(session_id)
    if info is None:
        raise HTTPException(404, "Unknown session")
    if info["principal_id"] == identity.principal_id:
        return  # the owner
    if (
        not identity.is_guest
        and info["tenant_id"] == identity.tenant_id
        and storage.membership_role(identity.principal_id, identity.tenant_id)
        in ("teacher", "manager")
    ):
        return  # a reviewer of this session's tenant
    raise HTTPException(403, "This isn't your session.")


@app.post("/voice-token")
async def voice_token(identity: RequiredIdentity, request: Request) -> dict:
    """Mint a short-lived token so the browser can open its own line to Gemini.

    Requires an identity (a guest counts) so a fully anonymous caller can't mint
    tokens, and is rate-limited per (identity, IP) because every token costs money
    and guests deliberately don't sign in. The audio never touches this server —
    which is why it can be deployed anywhere. See `app/services/voice_token.py`.
    """
    if not rate_limit.allow(f"{identity.principal_id}|{_client_ip(request)}"):
        raise HTTPException(429, "Too many voice sessions started. Please wait a little.")
    try:
        return await voice_token_service.mint()
    except Exception as exc:
        logger.exception("Could not mint a voice token")
        raise HTTPException(502, "The voice service is unavailable right now.") from exc


@app.post("/practice/sessions", response_model=SessionOut)
def create_practice_session(identity: RequiredIdentity) -> SessionOut:
    """Start a practice conversation.

    No candidate details: practice places nobody, so there is no reason to hold a
    name and email against the recording. It's still stamped with the principal so
    it shows up in that learner's history.
    """
    session_id = uuid.uuid4().hex
    storage.create_session(
        session_id,
        {},
        mode="practice",
        principal_id=identity.principal_id,
        tenant_id=identity.tenant_id,
    )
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

    try:
        async with asyncio.timeout(SCORING_TIMEOUT_SECONDS):
            async with storage.open_part_audio(session_id, "conversation") as audio_path:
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
def get_practice_review(session_id: str, identity: RequiredIdentity) -> dict:
    _require_can_read(session_id, identity)
    review = storage.get_review(session_id)
    if review is None:
        raise HTTPException(404, "No review for this session yet")
    return review


@app.post("/writing/submissions")
async def submit_writing(
    identity: RequiredIdentity,
    prompt: str = Form(...),
    file: UploadFile = File(...),
) -> dict:
    """Grade an uploaded essay against IELTS Writing. Creates a mode='writing'
    session stamped with the caller, extracts the text, grades it against the
    candidate's own prompt, and stores the result — one long call, like a review.
    """
    data = await file.read()
    try:
        essay = document_text.extract_text(file.filename or "", data)
    except (document_text.UnsupportedDocument, document_text.NoExtractableText) as exc:
        raise HTTPException(400, str(exc)) from exc

    session_id = uuid.uuid4().hex
    storage.create_session(
        session_id,
        {},
        mode="writing",
        principal_id=identity.principal_id,
        tenant_id=identity.tenant_id,
    )
    try:
        async with asyncio.timeout(SCORING_TIMEOUT_SECONDS):
            result = await writing_pipeline.grade_submission(prompt, essay)
    except TimeoutError as exc:
        raise HTTPException(504, "Grading took too long. Your essay is saved.") from exc
    except Exception as exc:
        logger.exception("Writing grade failed for session %s", session_id)
        raise HTTPException(502, "We couldn't grade this writing.") from exc

    storage.save_writing_result(
        session_id=session_id,
        prompt=prompt,
        essay=essay,
        writing=result["writing"],
        feedback=result["feedback"],
        held=result["held"],
        hold_reasons=result["hold_reasons"],
        rubric_version=result["rubric_version"],
        grader_model=result["grader_model"],
        prompt_version=result["prompt_version"],
    )
    return {"session_id": session_id, **result}


@app.get("/writing/{session_id}")
def get_writing(session_id: str, identity: RequiredIdentity) -> dict:
    """A stored writing result — for history detail, and a teacher reading a held
    essay. Owner, or a teacher of the session's tenant."""
    _require_can_read(session_id, identity)
    result = storage.get_writing_result(session_id)
    if result is None:
        raise HTTPException(404, "No writing result for this session")
    return result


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
def get_result(session_id: str, identity: RequiredIdentity) -> dict:
    _require_can_read(session_id, identity)
    result = storage.get_result(session_id)
    if result is None:
        raise HTTPException(404, "No result for this session yet")
    return result


@app.get("/sessions/{session_id}/parts")
def list_session_parts(session_id: str, identity: RequiredIdentity) -> list[dict]:
    """The recorded parts of a session (id + prompt), so a teacher can pick one to
    hear. Same read rule as the result: the owner, or a teacher of its tenant."""
    _require_can_read(session_id, identity)
    return storage.list_parts(session_id)


@app.get("/sessions/{session_id}/parts/{part_id}/audio")
def part_audio(session_id: str, part_id: str, identity: RequiredIdentity) -> Response:
    """Stream one part's recording so a teacher can listen before releasing. The
    Blob store is private (student audio is PII), so the bytes are proxied here
    behind the same owner/teacher check — never handed out as a public URL."""
    _require_can_read(session_id, identity)
    data = storage.get_part_audio_bytes(session_id, part_id)
    if data is None:
        raise HTTPException(404, "No audio for that part")
    return Response(content=data, media_type="audio/wav")


@app.get("/review-queue")
def review_queue(identity: TeacherIdentity) -> list[dict]:
    """The tenant's human-review queue (spec §6) — held results a teacher confirms.
    Teacher/manager only, scoped to their tenant (IDENTITY doc §6)."""
    return storage.list_held(identity.tenant_id)


@app.post("/sessions/{session_id}/release")
def release(session_id: str, identity: TeacherIdentity) -> dict:
    """A teacher confirms a held result stands, releasing it to the student.
    Scoped to the reviewer's tenant — no reaching into another centre's sessions."""
    info = storage.session_identity(session_id)
    if info is None:
        raise HTTPException(404, "Unknown session")
    if info["tenant_id"] != identity.tenant_id:
        raise HTTPException(403, "Not your centre's session.")
    if not storage.release_result(session_id):
        raise HTTPException(404, "No held result to release.")
    return {"released": True}


@app.get("/dashboard")
def dashboard(identity: TeacherIdentity) -> dict:
    """The whole-centre picture — counts, level/band distributions, common
    weaknesses, weekly activity, recent sessions. Staff only (teacher/manager),
    scoped to their tenant like every other read."""
    return storage.dashboard_stats(identity.tenant_id)


@app.get("/members")
def members(identity: ManagerIdentity) -> list[dict]:
    """The tenant's members and their roles, for the manager screen."""
    return storage.list_members(identity.tenant_id)


@app.post("/members/{principal_id}/role")
def set_member_role(principal_id: str, body: RoleIn, identity: ManagerIdentity) -> dict:
    """Change a member's role within the manager's tenant.

    A manager can't change their OWN role here — that both prevents self-lockout
    and stops a sole manager demoting themselves with no one left to manage.
    """
    if body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(400, f"Role must be one of {', '.join(ASSIGNABLE_ROLES)}.")
    if principal_id == identity.principal_id:
        raise HTTPException(403, "You can't change your own role.")
    if not storage.set_member_role(principal_id, identity.tenant_id, body.role):
        raise HTTPException(404, "No such member in your centre.")
    return {"principal_id": principal_id, "role": body.role}

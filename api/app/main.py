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
    PlatformAdminIdentity,
    RequiredIdentity,
    SignedInIdentity,
    TeacherIdentity,
)
from app.services.roles import ASSIGNABLE_ROLES, ROLE_HIERARCHY, role_rank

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
    await storage.init()
    _warn_about_misconfiguration()
    yield
    await storage.close()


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


class InviteIn(BaseModel):
    email: str
    role: str


class CentreIn(BaseModel):
    name: str
    owner_email: str


@app.post("/sessions", response_model=SessionOut)
async def create_session(candidate: CandidateIn, identity: RequiredIdentity) -> SessionOut:
    session_id = uuid.uuid4().hex
    await storage.create_session(
        session_id,
        candidate.model_dump(),
        mode="placement",
        principal_id=identity.principal_id,
        tenant_id=identity.tenant_id,
    )
    return SessionOut(session_id=session_id)


@app.get("/history")
async def history(identity: RequiredIdentity) -> list[dict]:
    """A principal's past sessions with their outcomes, newest first.

    The principal is the signed-in user (from the verified JWT) or the guest (from
    X-Guest-Id); the read is scoped to their tenant (IDENTITY doc §6).
    """
    return await storage.list_history(identity.principal_id, identity.tenant_id)


@app.post("/claim")
async def claim(body: ClaimIn, identity: SignedInIdentity) -> dict:
    """Merge a guest's sessions into the signed-in account — the "sign in and keep
    what you did as a guest" step.

    Only ids of the guest_<uuid> shape are accepted, so a signed-in caller can
    never point this at another principal's real (uuid) sessions and steal them.
    """
    if not body.guest_id.startswith("guest_"):
        raise HTTPException(400, "Only a guest id can be claimed.")
    moved = await storage.claim_guest_sessions(
        body.guest_id, identity.principal_id, identity.tenant_id
    )
    return {"claimed": moved}


def _client_ip(request: Request) -> str:
    """The caller's IP for rate-limiting. Behind FastAPI Cloud's proxy the real
    client is the first hop in X-Forwarded-For, not request.client."""
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


# Upload ceilings. A two-minute webm clip is a few MB and an essay file is
# kilobytes, so these are generous for every legitimate use — they exist so a
# hostile client can't feed an unbounded body into memory.
MAX_AUDIO_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_DOCUMENT_UPLOAD_BYTES = 10 * 1024 * 1024

# Grading calls Gemini Pro — real money per call, like /voice-token. A student
# grades a handful of things an hour; only a script hits this ceiling.
GRADE_MAX_PER_HOUR = 12


async def _read_limited(file: UploadFile, max_bytes: int) -> bytes:
    """Read an upload up to a ceiling, 413 beyond it — in chunks, so an oversized
    body is rejected after one chunk too many rather than materialised in full."""
    chunks: list[bytes] = []
    total = 0
    while chunk := await file.read(1024 * 1024):
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(413, f"File too large (over {max_bytes // (1024 * 1024)}MB).")
        chunks.append(chunk)
    return b"".join(chunks)


def _guard_grading_budget(key_owner: str, request: Request) -> None:
    """One shared budget across the endpoints that spend Gemini money."""
    if not rate_limit.allow(
        f"grade|{key_owner}|{_client_ip(request)}", max_per_window=GRADE_MAX_PER_HOUR
    ):
        raise HTTPException(429, "Too many gradings in a short time. Please wait a little.")


async def _require_can_read(session_id: str, identity: Identity) -> None:
    """Who may read a session's result/review: its owner, or a teacher-or-above of
    the tenant that owns it (IDENTITY doc §6). A guest is only ever an owner.

    The role check reads the ladder rank of the caller's role in their ACTIVE
    tenant (fresh on the Identity this request) — and the session must belong to
    that same tenant, so a teacher at centre A never reads centre B's sessions
    however many memberships they hold.
    """
    info = await storage.session_identity(session_id)
    if info is None:
        raise HTTPException(404, "Unknown session")
    if info["principal_id"] == identity.principal_id:
        return  # the owner
    if (
        not identity.is_guest
        and info["tenant_id"] == identity.tenant_id
        and role_rank(identity.role) >= ROLE_HIERARCHY["teacher"]
    ):
        return  # a reviewer of this session's tenant
    raise HTTPException(403, "This isn't your session.")


@app.get("/me")
async def me(identity: RequiredIdentity) -> dict:
    """Who am I, where am I acting, and what may I do there — fetched by the UI
    independently of page data, so a data error can never hide a permission the
    caller has (MULTI-CENTRE doc §5 rule 3). Also the tenant switcher's source:
    every membership, with the active one marked.
    """
    memberships = (
        [] if identity.is_guest else await storage.list_memberships(identity.principal_id)
    )
    active = next(
        (m for m in memberships if m["tenant_id"] == identity.tenant_id),
        {"tenant_id": identity.tenant_id, "role": identity.role, "name": None, "kind": None},
    )
    return {
        "principal_id": identity.principal_id,
        "is_guest": identity.is_guest,
        "is_platform_admin": identity.is_platform_admin,
        "tenant": active,
        "memberships": memberships,
    }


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
async def create_practice_session(identity: RequiredIdentity) -> SessionOut:
    """Start a practice conversation.

    No candidate details: practice places nobody, so there is no reason to hold a
    name and email against the recording. It's still stamped with the principal so
    it shows up in that learner's history.
    """
    session_id = uuid.uuid4().hex
    await storage.create_session(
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
        parts = await storage.list_parts(session_id)
        part = next((p for p in parts if p["part_id"] == part_id), None)
        if part is not None:
            return part
        if asyncio.get_running_loop().time() >= deadline:
            return None
        await asyncio.sleep(RECORDING_POLL_SECONDS)


@app.post("/practice/{session_id}/review")
async def review_practice(session_id: str, request: Request) -> dict:
    """Review a finished practice conversation: transcribe it, measure it, coach.

    Deliberately not a score. See `app/services/coaching.py`. Keyed by the
    unguessable session id rather than an identity, so the grading budget here
    is per-IP.
    """
    _guard_grading_budget("anon", request)
    if not await storage.session_exists(session_id):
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

    await storage.save_review(
        session_id, transcript=transcript, features=features, coaching=coaching
    )
    return {"transcript": transcript, "features": features, "coaching": coaching}


@app.get("/practice/{session_id}/review")
async def get_practice_review(session_id: str, identity: RequiredIdentity) -> dict:
    await _require_can_read(session_id, identity)
    review = await storage.get_review(session_id)
    if review is None:
        raise HTTPException(404, "No review for this session yet")
    return review


@app.post("/writing/submissions")
async def submit_writing(
    identity: RequiredIdentity,
    request: Request,
    prompt: str = Form(...),
    file: UploadFile = File(...),
) -> dict:
    """Grade an uploaded essay against IELTS Writing. Creates a mode='writing'
    session stamped with the caller, extracts the text, grades it against the
    candidate's own prompt, and stores the result — one long call, like a review.
    """
    # Budget first: it guards the Gemini spend AND the parse CPU behind it.
    _guard_grading_budget(identity.principal_id, request)
    data = await _read_limited(file, MAX_DOCUMENT_UPLOAD_BYTES)
    try:
        # Parsing a docx/pdf is CPU work — off the loop like everything else here.
        essay = await asyncio.to_thread(document_text.extract_text, file.filename or "", data)
    except (document_text.UnsupportedDocument, document_text.NoExtractableText) as exc:
        raise HTTPException(400, str(exc)) from exc

    session_id = uuid.uuid4().hex
    await storage.create_session(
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

    await storage.save_writing_result(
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
async def get_writing(session_id: str, identity: RequiredIdentity) -> dict:
    """A stored writing result — for history detail, and a teacher reading a held
    essay. Owner, or a teacher of the session's tenant."""
    await _require_can_read(session_id, identity)
    result = await storage.get_writing_result(session_id)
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
    if not await storage.session_exists(session_id):
        raise HTTPException(404, "Unknown session")

    chunks = [
        data for f in audio if (data := await _read_limited(f, MAX_AUDIO_UPLOAD_BYTES))
    ]
    if not chunks:
        raise HTTPException(400, "Empty audio upload")

    try:
        # PyAV decode (CPU) + the Blob upload run in threads inside storage.
        await storage.save_part_audio(session_id, part_id, prompt, chunks)
    except storage.NoDecodableAudio as exc:
        # The part is simply lost — say so, rather than 500-ing. It shows up as
        # missing audio at scoring time, which holds the result for a human.
        raise HTTPException(422, f"No usable audio in {part_id}: {exc}") from exc

    return {"stored": part_id, "clips": len(chunks), "bytes": sum(len(c) for c in chunks)}


@app.post("/sessions/{session_id}/score")
async def score(session_id: str, request: Request) -> dict:
    # Scoring runs two Gemini Pro graders — the priciest call in the app.
    _guard_grading_budget("anon", request)
    if not await storage.session_exists(session_id):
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
async def get_result(session_id: str, identity: RequiredIdentity) -> dict:
    await _require_can_read(session_id, identity)
    result = await storage.get_result(session_id)
    if result is None:
        raise HTTPException(404, "No result for this session yet")
    return result


@app.get("/sessions/{session_id}/parts")
async def list_session_parts(session_id: str, identity: RequiredIdentity) -> list[dict]:
    """The recorded parts of a session (id + prompt), so a teacher can pick one to
    hear. Same read rule as the result: the owner, or a teacher of its tenant."""
    await _require_can_read(session_id, identity)
    return await storage.list_parts(session_id)


@app.get("/sessions/{session_id}/parts/{part_id}/audio")
async def part_audio(session_id: str, part_id: str, identity: RequiredIdentity) -> Response:
    """Stream one part's recording so a teacher can listen before releasing. The
    Blob store is private (student audio is PII), so the bytes are proxied here
    behind the same owner/teacher check — never handed out as a public URL."""
    await _require_can_read(session_id, identity)
    data = await storage.get_part_audio_bytes(session_id, part_id)
    if data is None:
        raise HTTPException(404, "No audio for that part")
    return Response(content=data, media_type="audio/wav")


@app.get("/review-queue")
async def review_queue(identity: TeacherIdentity) -> list[dict]:
    """The tenant's human-review queue (spec §6) — held results a teacher confirms.
    Teacher/manager only, scoped to their tenant (IDENTITY doc §6)."""
    return await storage.list_held(identity.tenant_id)


@app.post("/sessions/{session_id}/release")
async def release(session_id: str, identity: TeacherIdentity) -> dict:
    """A teacher confirms a held result stands, releasing it to the student.
    Scoped to the reviewer's tenant — no reaching into another centre's sessions."""
    info = await storage.session_identity(session_id)
    if info is None:
        raise HTTPException(404, "Unknown session")
    if info["tenant_id"] != identity.tenant_id:
        raise HTTPException(403, "Not your centre's session.")
    if not await storage.release_result(session_id):
        raise HTTPException(404, "No held result to release.")
    return {"released": True}


@app.get("/dashboard")
async def dashboard(identity: TeacherIdentity) -> dict:
    """The whole-centre picture — counts, level/band distributions, common
    weaknesses, weekly activity, recent sessions. Staff only (teacher/manager),
    scoped to their tenant like every other read."""
    return await storage.dashboard_stats(identity.tenant_id)


@app.get("/members")
async def members(identity: ManagerIdentity) -> list[dict]:
    """The tenant's members and their roles, for the manager screen."""
    return await storage.list_members(identity.tenant_id)


@app.post("/members/{principal_id}/role")
async def set_member_role(principal_id: str, body: RoleIn, identity: ManagerIdentity) -> dict:
    """Change a member's role within the manager's tenant.

    Three rules: only in-app assignable roles ('owner' comes from provisioning,
    never a role edit); never your OWN role (prevents self-lockout, and a sole
    manager can't strand the tenant); and never someone who OUTRANKS you (a
    manager can't demote the owner).
    """
    if body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(400, f"Role must be one of {', '.join(ASSIGNABLE_ROLES)}.")
    if principal_id == identity.principal_id:
        raise HTTPException(403, "You can't change your own role.")
    current = await storage.membership_role(principal_id, identity.tenant_id)
    if current is None:
        raise HTTPException(404, "No such member in your centre.")
    if role_rank(current) > role_rank(identity.role):
        raise HTTPException(403, "You can't change the role of someone above you.")
    if not await storage.set_member_role(principal_id, identity.tenant_id, body.role):
        raise HTTPException(404, "No such member in your centre.")
    return {"principal_id": principal_id, "role": body.role}


# --- invites (manager → teachers/students) -------------------------------------


@app.get("/invites")
async def invites(identity: ManagerIdentity) -> list[dict]:
    """The centre's open invites — who's been asked in and hasn't signed in yet."""
    return await storage.list_invites(identity.tenant_id)


@app.post("/invites")
async def create_invite(body: InviteIn, identity: ManagerIdentity) -> dict:
    """Invite someone into the centre by email. Redeemed automatically the first
    time that email signs in (verified against the JWT's email claim), then the
    membership is anchored to their account forever — email is bootstrap only.
    """
    email = body.email.strip().lower()
    if "@" not in email or len(email) < 3:
        raise HTTPException(400, "That doesn't look like an email address.")
    if body.role not in ASSIGNABLE_ROLES:
        raise HTTPException(400, f"Role must be one of {', '.join(ASSIGNABLE_ROLES)}.")
    invite_id = await storage.create_invite(identity.tenant_id, email, body.role)
    return {"invite_id": invite_id, "email": email, "role": body.role}


@app.delete("/invites/{invite_id}")
async def revoke_invite(invite_id: str, identity: ManagerIdentity) -> dict:
    """Withdraw an open invite before it's redeemed."""
    if not await storage.delete_invite(invite_id, identity.tenant_id):
        raise HTTPException(404, "No such open invite at your centre.")
    return {"revoked": True}


# --- platform tier (the SaaS operator — MULTI-CENTRE doc §4) -------------------


@app.get("/platform/tenants")
async def platform_tenants(identity: PlatformAdminIdentity) -> list[dict]:
    """Every centre with member/invite counts — the operator's overview."""
    return await storage.list_tenants()


@app.post("/platform/tenants")
async def platform_create_tenant(body: CentreIn, identity: PlatformAdminIdentity) -> dict:
    """Onboard a centre: the tenant AND its first owner in one call, so a
    memberless tenant can never exist (phenau's documented footgun). The owner
    arrives as an open invite redeemed on their first verified sign-in — never a
    direct attach by display email, which a client-sent header could spoof.
    """
    name = body.name.strip()
    owner_email = body.owner_email.strip().lower()
    if not name:
        raise HTTPException(400, "The centre needs a name.")
    if "@" not in owner_email or len(owner_email) < 3:
        raise HTTPException(400, "That doesn't look like an email address.")
    tenant_id = await storage.create_tenant(name)
    invite_id = await storage.create_invite(tenant_id, owner_email, "owner")
    logger.info(
        "Platform admin %s created centre %s (%s) with owner invite for %s",
        identity.principal_id, tenant_id, name, owner_email,
    )
    return {
        "tenant_id": tenant_id,
        "name": name,
        "owner_invite_id": invite_id,
        "owner_email": owner_email,
    }

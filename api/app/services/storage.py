"""Durable storage: Postgres (Neon) for records, Vercel Blob for audio.

The measure/judge/gate architecture never touches this module — it works on data
handed to it — so swapping the floor from SQLite + local files to Neon + Blob is
invisible to everything downstream. That was the point of routing all storage
through one place.

Three things are worth knowing before changing it:

- **Everything is async over one connection pool.** The API is asyncio; a sync
  DB call here would stall every in-flight request for the length of a Neon
  round-trip. Connections come from an `AsyncConnectionPool` (opened lazily,
  closed by the app's lifespan), so a request costs a pool checkout, not a TLS
  handshake. `pool.connection()` commits on clean exit and rolls back on error —
  the same contract the old per-call connection had.
- **Audio is read back through `open_part_audio`, not a path.** The recording
  lives in Blob now, so a caller can't just open a file. The context manager
  fetches it into a temp file and yields a local `Path`, so `audio_features` and
  `gemini` keep taking a plain `Path` and never learn where the bytes live.
- **Decoding is pure Python (PyAV), no ffmpeg binary** — and CPU-bound, so it
  runs in a worker thread, as do the calls into the (sync) Vercel Blob SDK. Only
  this module decodes — `gemini` reads the stored WAV as-is.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import wave
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import av
import psycopg
from av.audio.resampler import AudioResampler
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool
from vercel import blob

from app.config import BLOB_READ_WRITE_TOKEN, DATABASE_URL
from app.services.roles import ROLE_HIERARCHY, role_rank

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16_000

# The one centre tenant every session belongs to for now. A fixed sentinel so
# init() can create it idempotently. The model is multi-tenant (IDENTITY doc §8:
# "model for multi-tenant, enforce minimally") — a second centre is a row, not a
# migration — but on day one there is exactly this one.
DEFAULT_TENANT_ID = "00000000-0000-0000-0000-000000000001"

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id           text PRIMARY KEY,
    created_at   timestamptz NOT NULL,
    candidate    jsonb NOT NULL,
    status       text NOT NULL DEFAULT 'collecting',
    -- 'placement' is the five-part test that decides a class; 'practice' is a
    -- free conversation that decides nothing. Stored together, never confused.
    mode         text NOT NULL DEFAULT 'placement',
    -- Who this session belongs to — stamped at create (IDENTITY doc §5). Holds
    -- EITHER a 'guest_<uuid>' (an anonymous browser, no principals row) OR a real
    -- principals.id (a signed-in user). Text, not a uuid FK, precisely so the two
    -- can share one column; DB-level uuid/FK hardening waits for a migration tool.
    principal_id text,
    -- Which tenant (centre) owns this session. One centre for now (DEFAULT_TENANT_ID),
    -- but every row already knows its tenant, so a second centre is a row not a
    -- migration (IDENTITY doc §8). Added via ALTER too, for pre-tenancy databases.
    tenant_id    text
);

CREATE TABLE IF NOT EXISTS parts (
    session_id  text NOT NULL,
    part_id     text NOT NULL,
    prompt      text NOT NULL,
    audio_url   text NOT NULL,   -- the private Blob URL, not a local path
    created_at  timestamptz NOT NULL,
    PRIMARY KEY (session_id, part_id)
);

-- Coaching from a practice conversation. A separate table from `results` on
-- purpose: that one holds scores that place a student, this one holds advice
-- that places nobody.
CREATE TABLE IF NOT EXISTS reviews (
    session_id  text PRIMARY KEY,
    created_at  timestamptz NOT NULL,
    transcript  text NOT NULL,
    features    jsonb NOT NULL,
    coaching    jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS results (
    session_id            text PRIMARY KEY,
    created_at            timestamptz NOT NULL,
    evidence_hash         text NOT NULL,
    rubric_version        text NOT NULL,
    mapping_table_version text NOT NULL,
    grader_model          text NOT NULL,
    prompt_version        text NOT NULL,
    evidence              jsonb NOT NULL,
    pathways              jsonb NOT NULL,
    ielts                 jsonb NOT NULL,
    feedback              jsonb NOT NULL,
    held                  boolean NOT NULL,
    hold_reasons          jsonb NOT NULL
);

-- A writing submission graded against IELTS Writing. A separate table from
-- `results` for the same reason `reviews` is: a different assessment with
-- different criteria — four writing bands, no Pathways, no audio. The essay text
-- is the graded artifact (kept for teacher review); the original file is not stored.
CREATE TABLE IF NOT EXISTS writing_results (
    session_id     text PRIMARY KEY,
    created_at     timestamptz NOT NULL,
    prompt         text NOT NULL,   -- the task the candidate set themselves
    essay          text NOT NULL,   -- the extracted essay text
    writing        jsonb NOT NULL,  -- the four criteria + overall_band
    feedback       jsonb NOT NULL,
    held           boolean NOT NULL,
    hold_reasons   jsonb NOT NULL,
    rubric_version text NOT NULL,
    grader_model   text NOT NULL,
    prompt_version text NOT NULL
);

-- Identity & tenancy (IDENTITY doc §4). The cardinal split: a principal is WHO
-- you are (one per human, global); a membership is WHAT you may do in a tenant.
-- Never merged — that is phenau_v3's hardest-won lesson.

-- A real, signed-in person. Guests are NOT here — a guest is just a 'guest_<uuid>'
-- stamped onto a session — so clerk_user_id can be the honest NOT NULL bridge.
CREATE TABLE IF NOT EXISTS principals (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    clerk_user_id text UNIQUE NOT NULL,   -- the durable bridge to Clerk (its `sub`)
    -- A display label so a manager can tell members apart — clerk_user_id is
    -- opaque. NOT identity (that's clerk_user_id) and never shown to graders;
    -- captured from the token/header at sign-in. Nullable until first seen.
    email         text,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- A space that owns data. A centre is a tenant; a B2C user's personal space would
-- also be one (kind='personal'), so there is never a NULL-tenant special case.
CREATE TABLE IF NOT EXISTS tenants (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind       text NOT NULL,             -- 'centre' | 'personal'
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- A principal's role within one tenant. One role per person per tenant. Flat by
-- design (IDENTITY doc §6) — a permissions table is the later runway. The role
-- CHECK constraint is added in init(), generated from the code ladder so the two
-- can never drift.
CREATE TABLE IF NOT EXISTS memberships (
    principal_id uuid NOT NULL REFERENCES principals(id),
    tenant_id    uuid NOT NULL REFERENCES tenants(id),
    role         text NOT NULL,           -- one rung of roles.ROLE_HIERARCHY
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (principal_id, tenant_id)
);

-- An invitation into a tenant, redeemed on sign-in by email match and anchored
-- to the principal forever after (email = bootstrap only, MULTI-CENTRE doc §4).
-- Deliberately queryable across tenants: redemption happens at sign-in, when
-- there is no tenant context yet.
CREATE TABLE IF NOT EXISTS pending_invites (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   uuid NOT NULL REFERENCES tenants(id),
    email       text NOT NULL,            -- lowercased at write
    role        text NOT NULL,            -- one rung of roles.ROLE_HIERARCHY
    created_at  timestamptz NOT NULL DEFAULT now(),
    redeemed_at timestamptz,
    redeemed_by uuid REFERENCES principals(id)
);
"""


class NoDecodableAudio(Exception):
    """Every clip in the part was empty or undecodable."""


# --- the pool -----------------------------------------------------------------

_pool: AsyncConnectionPool | None = None


async def _ensure_pool() -> AsyncConnectionPool:
    """The process-wide connection pool, opened on first use.

    Lazy rather than import-time so scripts and tests can import this module
    without a database, and so the pool is created on the running event loop.
    """
    global _pool
    if _pool is None:
        if not DATABASE_URL:
            raise RuntimeError("DATABASE_URL is not set — copy api/.env.example to api/.env")
        pool = AsyncConnectionPool(
            DATABASE_URL,
            min_size=1,
            max_size=10,
            open=False,
            kwargs={"row_factory": dict_row},
            # Neon quietly drops idle connections; checking at checkout swaps a
            # dead one for a fresh one instead of failing the request.
            check=AsyncConnectionPool.check_connection,
        )
        await pool.open()
        _pool = pool
    return _pool


@asynccontextmanager
async def connect() -> AsyncIterator[psycopg.AsyncConnection]:
    """One pooled connection for one unit of work. Commits on clean exit, rolls
    back on exception — `pool.connection()`'s contract, same as the old
    connection-per-call version."""
    pool = await _ensure_pool()
    async with pool.connection() as conn:
        yield conn


async def close() -> None:
    """Shut the pool down (the app's lifespan calls this on exit)."""
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


async def init() -> None:
    async with connect() as conn:
        await conn.execute(SCHEMA)
        # For databases created before these columns existed. Postgres's
        # ADD COLUMN IF NOT EXISTS makes this idempotent; a real migration tool
        # takes over once the schema starts moving in earnest (IDENTITY doc). The
        # index comes after, so it never references a column that isn't there yet.
        await conn.execute("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS principal_id text")
        await conn.execute("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS tenant_id text")
        await conn.execute("ALTER TABLE principals ADD COLUMN IF NOT EXISTS email text")
        # The one centre every session belongs to for now. Fixed id → idempotent.
        await conn.execute(
            """INSERT INTO tenants (id, kind, name, created_at)
               VALUES (%s, 'centre', 'TOTAL', now())
               ON CONFLICT (id) DO NOTHING""",
            (DEFAULT_TENANT_ID,),
        )
        # Backfill: any session from before tenancy belongs to that one centre.
        await conn.execute(
            "UPDATE sessions SET tenant_id = %s WHERE tenant_id IS NULL",
            (DEFAULT_TENANT_ID,),
        )
        await conn.execute(
            "CREATE INDEX IF NOT EXISTS sessions_principal_idx "
            "ON sessions (principal_id, created_at DESC)"
        )
        # The role CHECK constraints, generated from the ONE ladder in roles.py so
        # DB and code can never disagree (MULTI-CENTRE doc §2: ladder + CHECK +
        # validators move together). Drop-and-recreate keeps this idempotent AND
        # picks up a new rung on the next boot after the code ladder gains one.
        allowed_roles = ", ".join(f"'{role}'" for role in ROLE_HIERARCHY)
        for table in ("memberships", "pending_invites"):
            await conn.execute(f"ALTER TABLE {table} DROP CONSTRAINT IF EXISTS {table}_role_check")
            await conn.execute(
                f"ALTER TABLE {table} ADD CONSTRAINT {table}_role_check "
                f"CHECK (role IN ({allowed_roles}))"
            )
        # One OPEN invite per (tenant, email); redeemed ones stay as history.
        await conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS pending_invites_open_idx "
            "ON pending_invites (tenant_id, email) WHERE redeemed_at IS NULL"
        )
        # Redemption looks up open invites by email alone (sign-in has no tenant).
        await conn.execute(
            "CREATE INDEX IF NOT EXISTS pending_invites_email_idx "
            "ON pending_invites (email) WHERE redeemed_at IS NULL"
        )


def _now() -> datetime:
    return datetime.now(timezone.utc)


# --- sessions -----------------------------------------------------------------


async def create_session(
    session_id: str,
    candidate: dict,
    mode: str = "placement",
    principal_id: str | None = None,
    tenant_id: str | None = None,
) -> None:
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO sessions (id, created_at, candidate, status, mode, principal_id, tenant_id)
               VALUES (%s, %s, %s, %s, %s, %s, %s)""",
            (session_id, _now(), Jsonb(candidate), "collecting", mode, principal_id, tenant_id),
        )


async def list_history(principal_id: str, tenant_id: str) -> list[dict]:
    """A principal's past sessions, newest first, each with a one-line summary of
    its outcome — the score for a placement, the coaching summary for practice.

    Scoped to the tenant too (IDENTITY doc §6: no unscoped read). For a guest and
    for today's single centre this is trivially satisfied, but the filter is the
    isolation seam a second centre relies on — so it goes in now, not later.
    """
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT s.id, s.mode, s.created_at, s.status,
                      r.pathways, r.ielts, r.held AS r_held,
                      rv.coaching,
                      w.writing AS w_writing, w.held AS w_held
               FROM sessions s
               LEFT JOIN results r ON r.session_id = s.id
               LEFT JOIN reviews rv ON rv.session_id = s.id
               LEFT JOIN writing_results w ON w.session_id = s.id
               WHERE s.principal_id = %s AND s.tenant_id = %s
               ORDER BY s.created_at DESC""",
            (principal_id, tenant_id),
        )
        rows = await cur.fetchall()

    history = []
    for row in rows:
        item = {
            "session_id": row["id"],
            "mode": row["mode"],
            "created_at": row["created_at"].isoformat(),
            "status": row["status"],
        }
        if row["pathways"]:  # a scored placement
            item["result"] = {
                "pathways_total": row["pathways"].get("total"),
                "pathways_level": row["pathways"].get("level"),
                "ielts_band": (row["ielts"] or {}).get("overall_band"),
                "held": row["r_held"],
            }
        if row["coaching"]:  # a reviewed practice
            item["review"] = {"summary": row["coaching"].get("summary")}
        if row["w_writing"]:  # a graded writing submission
            item["writing"] = {
                "overall_band": row["w_writing"].get("overall_band"),
                "held": row["w_held"],
            }
        history.append(item)
    return history


async def session_exists(session_id: str) -> bool:
    async with connect() as conn:
        cur = await conn.execute("SELECT 1 FROM sessions WHERE id = %s", (session_id,))
        row = await cur.fetchone()
    return row is not None


async def session_identity(session_id: str) -> dict | None:
    """The principal_id + tenant_id stamped on a session, or None if it doesn't
    exist. Used to enforce who may read it: the owner, or a teacher of its tenant."""
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT principal_id, tenant_id FROM sessions WHERE id = %s", (session_id,)
        )
        row = await cur.fetchone()
    return dict(row) if row else None


# --- identity: principals, memberships, claim ---------------------------------


async def find_or_create_principal(clerk_user_id: str, email: str | None = None) -> str:
    """The principal id for a Clerk user, creating the row on first sight and
    refreshing its display email when one is supplied.

    ON CONFLICT ... DO UPDATE (rather than DO NOTHING) both keeps the email current
    AND lets the one statement RETURN the id every time — DO NOTHING skips the row
    on conflict, so RETURNING would give nothing for an existing user. COALESCE
    keeps a previously-stored email if this sign-in didn't carry one.
    """
    async with connect() as conn:
        cur = await conn.execute(
            """INSERT INTO principals (clerk_user_id, email, created_at)
               VALUES (%s, %s, now())
               ON CONFLICT (clerk_user_id)
                 DO UPDATE SET email = COALESCE(excluded.email, principals.email)
               RETURNING id""",
            (clerk_user_id, email),
        )
        row = await cur.fetchone()
    return str(row["id"])


async def ensure_membership(principal_id: str, tenant_id: str, role: str = "student") -> None:
    """Make sure the principal has a role in the tenant. No-op if they already do
    (their existing role is left untouched — this never demotes anyone)."""
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO memberships (principal_id, tenant_id, role, created_at)
               VALUES (%s, %s, %s, now())
               ON CONFLICT (principal_id, tenant_id) DO NOTHING""",
            (principal_id, tenant_id, role),
        )


async def membership_role(principal_id: str, tenant_id: str) -> str | None:
    """The caller's role in a tenant, or None if they have no membership there.
    The authorization half of the two-step check (IDENTITY doc §6): tenant scope
    first, then role."""
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT role FROM memberships WHERE principal_id = %s AND tenant_id = %s",
            (principal_id, tenant_id),
        )
        row = await cur.fetchone()
    return row["role"] if row else None


async def list_members(tenant_id: str) -> list[dict]:
    """Everyone with a membership in a tenant, for the manager screen. Identified
    by email (a display label); clerk_user_id is the real, opaque identity."""
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT p.id, p.email, p.clerk_user_id, m.role
               FROM memberships m JOIN principals p ON p.id = m.principal_id
               WHERE m.tenant_id = %s
               ORDER BY m.role, p.email NULLS LAST, p.created_at""",
            (tenant_id,),
        )
        rows = await cur.fetchall()
    return [
        {
            "principal_id": str(row["id"]),
            "email": row["email"],
            "clerk_user_id": row["clerk_user_id"],
            "role": row["role"],
        }
        for row in rows
    ]


async def set_member_role(principal_id: str, tenant_id: str, role: str) -> bool:
    """Change a member's role within a tenant. Returns False if that person has no
    membership in this tenant (so a manager can't touch another centre's member)."""
    async with connect() as conn:
        cur = await conn.execute(
            "UPDATE memberships SET role = %s WHERE principal_id = %s AND tenant_id = %s",
            (role, principal_id, tenant_id),
        )
        return cur.rowcount > 0


async def list_memberships(principal_id: str) -> list[dict]:
    """Every tenant a principal belongs to, with the tenant's name and kind — the
    basis for active-tenant resolution and the /me payload. Oldest-first, so
    "their first centre" is a deterministic default when no tenant is asked for."""
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT m.tenant_id, m.role, m.created_at, t.name, t.kind
               FROM memberships m JOIN tenants t ON t.id = m.tenant_id
               WHERE m.principal_id = %s
               ORDER BY m.created_at, m.tenant_id""",
            (principal_id,),
        )
        rows = await cur.fetchall()
    return [
        {
            "tenant_id": str(row["tenant_id"]),
            "role": row["role"],
            "name": row["name"],
            "kind": row["kind"],
        }
        for row in rows
    ]


# --- tenants & invites (multi-centre) ------------------------------------------


async def create_tenant(name: str, kind: str = "centre") -> str:
    """A new tenant (centre). Membership comes separately — the platform endpoint
    pairs this with an owner invite in the same call, so no memberless-tenant
    footgun (MULTI-CENTRE doc §4)."""
    async with connect() as conn:
        cur = await conn.execute(
            "INSERT INTO tenants (kind, name) VALUES (%s, %s) RETURNING id",
            (kind, name),
        )
        row = await cur.fetchone()
    return str(row["id"])


async def list_tenants() -> list[dict]:
    """Every tenant with a member count and open-invite count — the platform
    operator's view. Cross-tenant by design; only the super-admin reads it."""
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT t.id, t.kind, t.name, t.created_at,
                      (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id) AS members,
                      (SELECT count(*) FROM pending_invites i
                        WHERE i.tenant_id = t.id AND i.redeemed_at IS NULL) AS open_invites
               FROM tenants t
               ORDER BY t.created_at""",
        )
        rows = await cur.fetchall()
    return [
        {
            "tenant_id": str(row["id"]),
            "kind": row["kind"],
            "name": row["name"],
            "created_at": row["created_at"].isoformat(),
            "members": row["members"],
            "open_invites": row["open_invites"],
        }
        for row in rows
    ]


async def create_invite(tenant_id: str, email: str, role: str) -> str:
    """An open invitation into a tenant. One open invite per (tenant, email) —
    re-inviting the same address just updates the intended role."""
    async with connect() as conn:
        cur = await conn.execute(
            """INSERT INTO pending_invites (tenant_id, email, role)
               VALUES (%s, %s, %s)
               ON CONFLICT (tenant_id, email) WHERE redeemed_at IS NULL
                 DO UPDATE SET role = excluded.role, created_at = now()
               RETURNING id""",
            (tenant_id, email.strip().lower(), role),
        )
        row = await cur.fetchone()
    return str(row["id"])


async def list_invites(tenant_id: str) -> list[dict]:
    """A tenant's open invites, for the manage screen."""
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT id, email, role, created_at FROM pending_invites
               WHERE tenant_id = %s AND redeemed_at IS NULL
               ORDER BY created_at DESC""",
            (tenant_id,),
        )
        rows = await cur.fetchall()
    return [
        {
            "invite_id": str(row["id"]),
            "email": row["email"],
            "role": row["role"],
            "created_at": row["created_at"].isoformat(),
        }
        for row in rows
    ]


async def delete_invite(invite_id: str, tenant_id: str) -> bool:
    """Revoke an open invite. Tenant-scoped, so a manager can never revoke another
    centre's invite even with a guessed id."""
    async with connect() as conn:
        cur = await conn.execute(
            "DELETE FROM pending_invites WHERE id = %s AND tenant_id = %s AND redeemed_at IS NULL",
            (invite_id, tenant_id),
        )
        return cur.rowcount > 0


async def redeem_invites(principal_id: str, email: str) -> int:
    """Turn every open invite for a VERIFIED email into a membership; returns how
    many redeemed. Called at sign-in resolution — the email must come from the
    JWT's own claim, never a client-sent header, or any signed-in user could
    claim someone else's invite by spoofing the header.

    Rank-aware: an invite can raise an existing membership's role, never lower
    it — so a stray student-invite doesn't demote a manager. One transaction, so
    a membership is never created without its invite being marked redeemed.
    """
    normalized = email.strip().lower()
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT id, tenant_id, role FROM pending_invites
               WHERE email = %s AND redeemed_at IS NULL""",
            (normalized,),
        )
        invites = await cur.fetchall()
        for invite in invites:
            cur = await conn.execute(
                "SELECT role FROM memberships WHERE principal_id = %s AND tenant_id = %s",
                (principal_id, invite["tenant_id"]),
            )
            existing = await cur.fetchone()
            if existing is None:
                await conn.execute(
                    """INSERT INTO memberships (principal_id, tenant_id, role)
                       VALUES (%s, %s, %s)""",
                    (principal_id, invite["tenant_id"], invite["role"]),
                )
            elif role_rank(invite["role"]) > role_rank(existing["role"]):
                await conn.execute(
                    "UPDATE memberships SET role = %s WHERE principal_id = %s AND tenant_id = %s",
                    (invite["role"], principal_id, invite["tenant_id"]),
                )
            await conn.execute(
                "UPDATE pending_invites SET redeemed_at = now(), redeemed_by = %s WHERE id = %s",
                (principal_id, invite["id"]),
            )
    return len(invites)


async def claim_guest_sessions(guest_id: str, principal_id: str, tenant_id: str) -> int:
    """Re-stamp a guest's sessions onto a real principal — the "sign in and keep
    what you did as a guest" merge. Returns how many sessions moved.

    Only rows whose principal_id is exactly this guest_<uuid> are touched, so it
    can never sweep up another person's sessions.
    """
    async with connect() as conn:
        cur = await conn.execute(
            "UPDATE sessions SET principal_id = %s, tenant_id = %s WHERE principal_id = %s",
            (principal_id, tenant_id, guest_id),
        )
        return cur.rowcount


# --- audio: decode (PyAV), store (Blob), read back ----------------------------


def _decode_pcm(chunk: bytes) -> bytes | None:
    """Decode one browser clip to raw 16 kHz mono PCM. None if it can't be read.

    Clips are decoded one at a time because a candidate who taps "Done" the
    instant a question ends leaves MediaRecorder with a container header and no
    audio frames — undecodable — and isolating each clip means one bad answer
    costs that answer, not the whole part.
    """
    try:
        with av.open(io.BytesIO(chunk)) as container:
            resampler = AudioResampler(format="s16", layout="mono", rate=SAMPLE_RATE)
            out = bytearray()
            for frame in container.decode(audio=0):
                for resampled in resampler.resample(frame):
                    out += resampled.to_ndarray().tobytes()
            for resampled in resampler.resample(None):  # flush the resampler tail
                out += resampled.to_ndarray().tobytes()
    except Exception as exc:  # noqa: BLE001 — any failure on an untrusted clip means drop it
        logger.warning("Dropping undecodable clip (%d bytes): %s", len(chunk), exc)
        return None
    return bytes(out) or None


def _decode_chunks(chunks: list[bytes]) -> bytes:
    """Decode every readable clip and join them into one continuous PCM stream."""
    return b"".join(decoded for c in chunks if (decoded := _decode_pcm(c)) is not None)


def _pcm_to_wav_bytes(pcm: bytes, sample_rate: int = SAMPLE_RATE) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buffer.getvalue()


def _put_audio(session_id: str, part_id: str, wav_bytes: bytes) -> str:
    """Store a part's WAV in the private Blob store; return its URL. Sync (the
    Blob SDK is sync) — callers run it in a thread."""
    result = blob.put(
        f"{session_id}/{part_id}.wav",
        wav_bytes,
        access="private",  # student audio is PII — never a public URL
        content_type="audio/wav",
        overwrite=True,  # a re-uploaded part replaces the old one
        token=BLOB_READ_WRITE_TOKEN,
    )
    return result.url


async def _record_part(session_id: str, part_id: str, prompt: str, audio_url: str) -> None:
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO parts (session_id, part_id, prompt, audio_url, created_at)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (session_id, part_id) DO UPDATE SET
                 prompt = excluded.prompt,
                 audio_url = excluded.audio_url,
                 created_at = excluded.created_at""",
            (session_id, part_id, prompt, audio_url, _now()),
        )


async def save_part_audio(
    session_id: str, part_id: str, prompt: str, chunks: list[bytes]
) -> None:
    """Store a part uploaded by the browser as one or more webm clips.

    The PyAV decode is CPU work and the Blob put is a sync network call — both go
    to a thread so neither stalls the event loop.
    """
    pcm = await asyncio.to_thread(_decode_chunks, chunks)
    if not pcm:
        raise NoDecodableAudio("no clip in this part contained readable audio")
    audio_url = await asyncio.to_thread(
        _put_audio, session_id, part_id, _pcm_to_wav_bytes(pcm)
    )
    await _record_part(session_id, part_id, prompt, audio_url)


async def save_part_pcm(
    session_id: str, part_id: str, prompt: str, pcm: bytes, sample_rate: int
) -> None:
    """Store a part that arrives as raw PCM (the parked server-side recorder).

    Kept for `app/_parked_pipecat/`, which hands over decoded samples rather than
    webm. The live flow uploads webm and uses `save_part_audio`.
    """
    audio_url = await asyncio.to_thread(
        _put_audio, session_id, part_id, _pcm_to_wav_bytes(pcm, sample_rate)
    )
    await _record_part(session_id, part_id, prompt, audio_url)


@asynccontextmanager
async def open_part_audio(session_id: str, part_id: str) -> AsyncIterator[Path]:
    """Yield a LOCAL path to a part's audio, fetched from Blob into a temp file.

    Callers keep working with a plain `Path` and never learn the bytes live in
    Blob. The download runs in a thread — the Blob SDK is sync.
    """
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT audio_url FROM parts WHERE session_id = %s AND part_id = %s",
            (session_id, part_id),
        )
        row = await cur.fetchone()
    if row is None:
        raise FileNotFoundError(f"no stored audio for {session_id}/{part_id}")

    def _download() -> bytes:
        return blob.get(row["audio_url"], access="private", token=BLOB_READ_WRITE_TOKEN).content

    data = await asyncio.to_thread(_download)
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / f"{part_id}.wav"
        path.write_bytes(data)
        yield path


async def list_parts(session_id: str) -> list[dict]:
    """The parts of a session, in order — id and prompt only. The audio itself is
    fetched separately via `open_part_audio`."""
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT part_id, prompt FROM parts WHERE session_id = %s ORDER BY part_id",
            (session_id,),
        )
        rows = await cur.fetchall()
    return list(rows)


async def get_part_audio_bytes(session_id: str, part_id: str) -> bytes | None:
    """The stored WAV bytes for one part, or None if there's no such part. Used to
    stream a recording to a teacher reviewing a held result — the Blob store is
    private, so the bytes are proxied through the API, never a public URL."""
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT audio_url FROM parts WHERE session_id = %s AND part_id = %s",
            (session_id, part_id),
        )
        row = await cur.fetchone()
    if row is None:
        return None

    def _download() -> bytes:
        return blob.get(row["audio_url"], access="private", token=BLOB_READ_WRITE_TOKEN).content

    return await asyncio.to_thread(_download)


# --- results (placement) ------------------------------------------------------


def evidence_hash(evidence: list[dict]) -> str:
    return hashlib.sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()


async def save_result(
    *,
    session_id: str,
    evidence: list[dict],
    pathways: dict,
    ielts: dict,
    feedback: dict,
    held: bool,
    hold_reasons: list[str],
    rubric_version: str,
    mapping_table_version: str,
    grader_model: str,
    prompt_version: str,
) -> None:
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO results (
                 session_id, created_at, evidence_hash, rubric_version,
                 mapping_table_version, grader_model, prompt_version,
                 evidence, pathways, ielts, feedback, held, hold_reasons
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 evidence_hash = excluded.evidence_hash,
                 evidence = excluded.evidence,
                 pathways = excluded.pathways,
                 ielts = excluded.ielts,
                 feedback = excluded.feedback,
                 held = excluded.held,
                 hold_reasons = excluded.hold_reasons""",
            (
                session_id, _now(), evidence_hash(evidence), rubric_version,
                mapping_table_version, grader_model, prompt_version,
                Jsonb(evidence), Jsonb(pathways), Jsonb(ielts), Jsonb(feedback),
                held, Jsonb(hold_reasons),
            ),
        )
        await conn.execute(
            "UPDATE sessions SET status = %s WHERE id = %s",
            ("held" if held else "released", session_id),
        )


async def get_result(session_id: str) -> dict | None:
    async with connect() as conn:
        # candidate rides along for the report header (typed-in display name —
        # never identity, which is the session's principal_id).
        cur = await conn.execute(
            """SELECT r.*, s.candidate FROM results r
               JOIN sessions s ON s.id = r.session_id
               WHERE r.session_id = %s""",
            (session_id,),
        )
        row = await cur.fetchone()
    if row is None:
        return None
    # jsonb columns come back as Python objects already; timestamps as datetimes.
    row["created_at"] = row["created_at"].isoformat()
    return row


async def list_held(tenant_id: str) -> list[dict]:
    """The human-review queue for one tenant (spec §6). Tenant-scoped: a teacher at
    one centre never sees another centre's queue (IDENTITY doc §6)."""
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT r.session_id, r.created_at, r.hold_reasons, s.candidate
               FROM results r JOIN sessions s ON s.id = r.session_id
               WHERE r.held AND s.tenant_id = %s
               ORDER BY r.created_at DESC""",
            (tenant_id,),
        )
        rows = await cur.fetchall()
    return [
        {
            "session_id": row["session_id"],
            "created_at": row["created_at"].isoformat(),
            "hold_reasons": row["hold_reasons"],
            "candidate": row["candidate"],
        }
        for row in rows
    ]


async def release_result(session_id: str) -> bool:
    """Clear a result's hold — a teacher confirming the score stands. Returns False
    if there was no held result to release."""
    async with connect() as conn:
        cur = await conn.execute(
            "UPDATE results SET held = false WHERE session_id = %s AND held", (session_id,)
        )
        released = cur.rowcount > 0
        if released:
            await conn.execute(
                "UPDATE sessions SET status = 'released' WHERE id = %s", (session_id,)
            )
    return released


# --- reviews (practice) -------------------------------------------------------


async def save_review(
    session_id: str, *, transcript: str, features: dict, coaching: dict
) -> None:
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO reviews (session_id, created_at, transcript, features, coaching)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 transcript = excluded.transcript,
                 features = excluded.features,
                 coaching = excluded.coaching""",
            (session_id, _now(), transcript, Jsonb(features), Jsonb(coaching)),
        )
        await conn.execute(
            "UPDATE sessions SET status = %s WHERE id = %s", ("reviewed", session_id)
        )


async def get_review(session_id: str) -> dict | None:
    async with connect() as conn:
        cur = await conn.execute(
            "SELECT * FROM reviews WHERE session_id = %s", (session_id,)
        )
        row = await cur.fetchone()
    if row is None:
        return None
    row["created_at"] = row["created_at"].isoformat()
    return row


# --- dashboard ----------------------------------------------------------------

# Criterion keys → the labels staff see. Speaking and writing each contribute
# their four; the dashboard's "common weaknesses" counts the lowest-scoring one
# per scored session.
_SPEAKING_CRITERIA = {
    "fluency_coherence": "Fluency & Coherence",
    "lexical_resource": "Lexical Resource (speaking)",
    "grammatical_range_accuracy": "Grammatical Range (speaking)",
    "pronunciation": "Pronunciation",
}
_WRITING_CRITERIA = {
    "task_response": "Task Response",
    "coherence_cohesion": "Coherence & Cohesion",
    "lexical_resource": "Lexical Resource (writing)",
    "grammatical_range_accuracy": "Grammatical Range (writing)",
}


def _weakest(scores: dict, criteria: dict[str, str]) -> str | None:
    """The label of the lowest-scoring criterion in a result's jsonb, or None if
    the shape is missing/partial (a result saved by an older build)."""
    try:
        bands = {key: scores[key]["score"] for key in criteria}
    except (KeyError, TypeError):
        return None
    return criteria[min(bands, key=lambda k: bands[k])]


async def dashboard_stats(tenant_id: str) -> dict:
    """The whole-centre picture for the staff dashboard, in one pass.

    Pulls the tenant's most recent sessions (capped — a centre is hundreds of
    rows, not millions) and aggregates in Python: honest and simple. If a tenant
    ever outgrows the cap, the move is SQL GROUP BYs, not a bigger cap.
    """
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT s.id, s.mode, s.created_at, s.status, s.principal_id, s.candidate,
                      r.pathways, r.ielts, r.held AS r_held,
                      rv.session_id IS NOT NULL AS reviewed,
                      w.writing AS w_writing, w.held AS w_held
               FROM sessions s
               LEFT JOIN results r ON r.session_id = s.id
               LEFT JOIN reviews rv ON rv.session_id = s.id
               LEFT JOIN writing_results w ON w.session_id = s.id
               WHERE s.tenant_id = %s
               ORDER BY s.created_at DESC
               LIMIT 1000""",
            (tenant_id,),
        )
        rows = await cur.fetchall()

    now = _now()
    totals = {
        "placements": 0, "practices": 0, "writings": 0,
        "pending_review": 0, "writing_indicative": 0,
        "students": 0, "last_7_days": 0,
    }
    principals: set[str] = set()
    speaking_levels: dict[str, int] = {}
    writing_bands: dict[str, int] = {}
    weaknesses: dict[str, int] = {}
    weekly: dict[str, int] = {}
    recent: list[dict] = []

    for row in rows:
        mode = row["mode"]
        if mode == "placement":
            totals["placements"] += 1
        elif mode == "practice":
            totals["practices"] += 1
        elif mode == "writing":
            totals["writings"] += 1

        if row["principal_id"]:
            principals.add(row["principal_id"])
        age = now - row["created_at"]
        if age.days < 7:
            totals["last_7_days"] += 1
        # ISO year-week bucket, e.g. "2026-W30" — the page shows the last 8.
        iso = row["created_at"].isocalendar()
        weekly_key = f"{iso.year}-W{iso.week:02d}"
        weekly[weekly_key] = weekly.get(weekly_key, 0) + 1

        outcome = None
        if row["pathways"]:
            level = row["pathways"].get("level")
            band = (row["ielts"] or {}).get("overall_band")
            if level:
                speaking_levels[level] = speaking_levels.get(level, 0) + 1
            if row["r_held"]:
                totals["pending_review"] += 1
            if row["ielts"]:
                label = _weakest(row["ielts"], _SPEAKING_CRITERIA)
                if label:
                    weaknesses[label] = weaknesses.get(label, 0) + 1
            outcome = f"{level} · band {band}" if band is not None else level
        elif row["w_writing"]:
            band = row["w_writing"].get("overall_band")
            if band is not None:
                key = f"{band:g}"
                writing_bands[key] = writing_bands.get(key, 0) + 1
            if row["w_held"]:
                totals["writing_indicative"] += 1
            label = _weakest(row["w_writing"], _WRITING_CRITERIA)
            if label:
                weaknesses[label] = weaknesses.get(label, 0) + 1
            outcome = f"band {band}" if band is not None else None
        elif row["reviewed"]:
            outcome = "reviewed"

        if len(recent) < 10:
            candidate = row["candidate"] or {}
            recent.append({
                "session_id": row["id"],
                "mode": mode,
                "name": candidate.get("full_name") or None,
                "outcome": outcome or ("not finished" if row["status"] == "collecting" else "no result"),
                "held": bool(row["r_held"]) or bool(row["w_held"]),
                "created_at": row["created_at"].isoformat(),
            })

    totals["students"] = len(principals)
    return {
        "totals": totals,
        "speaking_levels": speaking_levels,
        "writing_bands": writing_bands,
        "weaknesses": sorted(
            ({"criterion": label, "count": count} for label, count in weaknesses.items()),
            key=lambda item: -item["count"],
        )[:5],
        "weekly": [
            {"week": week, "count": weekly[week]} for week in sorted(weekly)[-8:]
        ],
        "recent": recent,
    }


# --- writing results ----------------------------------------------------------


async def save_writing_result(
    *,
    session_id: str,
    prompt: str,
    essay: str,
    writing: dict,
    feedback: dict,
    held: bool,
    hold_reasons: list[str],
    rubric_version: str,
    grader_model: str,
    prompt_version: str,
) -> None:
    async with connect() as conn:
        await conn.execute(
            """INSERT INTO writing_results (
                 session_id, created_at, prompt, essay, writing, feedback,
                 held, hold_reasons, rubric_version, grader_model, prompt_version
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 prompt = excluded.prompt,
                 essay = excluded.essay,
                 writing = excluded.writing,
                 feedback = excluded.feedback,
                 held = excluded.held,
                 hold_reasons = excluded.hold_reasons""",
            (
                session_id, _now(), prompt, essay, Jsonb(writing), Jsonb(feedback),
                held, Jsonb(hold_reasons), rubric_version, grader_model, prompt_version,
            ),
        )
        await conn.execute(
            "UPDATE sessions SET status = %s WHERE id = %s",
            ("held" if held else "released", session_id),
        )


async def get_writing_result(session_id: str) -> dict | None:
    async with connect() as conn:
        cur = await conn.execute(
            """SELECT w.*, s.candidate FROM writing_results w
               JOIN sessions s ON s.id = w.session_id
               WHERE w.session_id = %s""",
            (session_id,),
        )
        row = await cur.fetchone()
    if row is None:
        return None
    row["created_at"] = row["created_at"].isoformat()
    return row


# --- retention (spec §8) ------------------------------------------------------


def purge_expired_audio(retention_days: int = 90) -> int:
    """NOT IMPLEMENTED. Spec §8: raw audio deleted on a retention policy while
    scores and transcripts are kept. Against Blob this is now straightforward —
    list `parts` older than the window, `blob.delete` each `audio_url`, null the
    column — but it needs a scheduled job (a Vercel Cron) to run it. Wire that
    before production; until then audio accumulates in the Blob store."""
    raise NotImplementedError("audio retention policy is not implemented yet")

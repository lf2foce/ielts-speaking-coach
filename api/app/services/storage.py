"""Durable storage: Postgres (Neon) for records, Vercel Blob for audio.

The measure/judge/gate architecture never touches this module — it works on data
handed to it — so swapping the floor from SQLite + local files to Neon + Blob is
invisible to everything downstream. That was the point of routing all storage
through one place.

Two things are worth knowing before changing it:

- **Audio is read back through `open_part_audio`, not a path.** The recording
  lives in Blob now, so a caller can't just open a file. The context manager
  fetches it into a temp file and yields a local `Path`, so `audio_features` and
  `gemini` keep taking a plain `Path` and never learn where the bytes live.
- **Decoding is pure Python (PyAV), no ffmpeg binary.** The browser records
  webm/opus; PyAV's wheel bundles the codecs, so there's nothing to `apt install`
  and no Docker. Only this module decodes — `gemini` reads the stored WAV as-is.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import json
import logging
import wave
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

import av
import psycopg
from av.audio.resampler import AudioResampler
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from vercel import blob

from app.config import BLOB_READ_WRITE_TOKEN, DATABASE_URL

logger = logging.getLogger(__name__)

SAMPLE_RATE = 16_000

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id           text PRIMARY KEY,
    created_at   timestamptz NOT NULL,
    candidate    jsonb NOT NULL,
    status       text NOT NULL DEFAULT 'collecting',
    -- 'placement' is the five-part test that decides a class; 'practice' is a
    -- free conversation that decides nothing. Stored together, never confused.
    mode         text NOT NULL DEFAULT 'placement',
    -- Who this session belongs to — stamped at create (IDENTITY doc §5). Until
    -- Clerk auth lands this is a mock id the browser generates and keeps; then it
    -- becomes the verified principal (clerk_user_id). Nullable only for that
    -- pre-auth window; the real thing is NOT NULL.
    principal_id text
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
"""


class NoDecodableAudio(Exception):
    """Every clip in the part was empty or undecodable."""


def init() -> None:
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not set — copy api/.env.example to api/.env")
    with connect() as conn:
        conn.execute(SCHEMA)
        # For a database created before principal_id existed. Postgres's
        # ADD COLUMN IF NOT EXISTS makes this idempotent; a real migration tool
        # takes over once the schema starts moving in earnest (IDENTITY doc). The
        # index comes after, so it never references a column that isn't there yet.
        conn.execute("ALTER TABLE sessions ADD COLUMN IF NOT EXISTS principal_id text")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS sessions_principal_idx "
            "ON sessions (principal_id, created_at DESC)"
        )


@contextmanager
def connect() -> Iterator[psycopg.Connection]:
    # One connection per operation. Neon's pooled endpoint (the URL must be the
    # `-pooler` host) absorbs the churn. If per-call TLS setup ever shows up as
    # latency under load, add psycopg_pool here — it's the one spot that changes.
    conn = psycopg.connect(DATABASE_URL, row_factory=dict_row)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _now() -> datetime:
    return datetime.now(timezone.utc)


# --- sessions -----------------------------------------------------------------


def create_session(
    session_id: str, candidate: dict, mode: str = "placement", principal_id: str | None = None
) -> None:
    with connect() as conn:
        conn.execute(
            """INSERT INTO sessions (id, created_at, candidate, status, mode, principal_id)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            (session_id, _now(), Jsonb(candidate), "collecting", mode, principal_id),
        )


def list_history(principal_id: str) -> list[dict]:
    """A principal's past sessions, newest first, each with a one-line summary of
    its outcome — the score for a placement, the coaching summary for practice."""
    with connect() as conn:
        rows = conn.execute(
            """SELECT s.id, s.mode, s.created_at, s.status,
                      r.pathways, r.ielts, r.held,
                      rv.coaching
               FROM sessions s
               LEFT JOIN results r ON r.session_id = s.id
               LEFT JOIN reviews rv ON rv.session_id = s.id
               WHERE s.principal_id = %s
               ORDER BY s.created_at DESC""",
            (principal_id,),
        ).fetchall()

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
                "held": row["held"],
            }
        if row["coaching"]:  # a reviewed practice
            item["review"] = {"summary": row["coaching"].get("summary")}
        history.append(item)
    return history


def session_exists(session_id: str) -> bool:
    with connect() as conn:
        row = conn.execute("SELECT 1 FROM sessions WHERE id = %s", (session_id,)).fetchone()
    return row is not None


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


def _pcm_to_wav_bytes(pcm: bytes, sample_rate: int = SAMPLE_RATE) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buffer.getvalue()


def _put_audio(session_id: str, part_id: str, wav_bytes: bytes) -> str:
    """Store a part's WAV in the private Blob store; return its URL."""
    result = blob.put(
        f"{session_id}/{part_id}.wav",
        wav_bytes,
        access="private",  # student audio is PII — never a public URL
        content_type="audio/wav",
        overwrite=True,  # a re-uploaded part replaces the old one
        token=BLOB_READ_WRITE_TOKEN,
    )
    return result.url


def _record_part(session_id: str, part_id: str, prompt: str, audio_url: str) -> None:
    with connect() as conn:
        conn.execute(
            """INSERT INTO parts (session_id, part_id, prompt, audio_url, created_at)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (session_id, part_id) DO UPDATE SET
                 prompt = excluded.prompt,
                 audio_url = excluded.audio_url,
                 created_at = excluded.created_at""",
            (session_id, part_id, prompt, audio_url, _now()),
        )


def save_part_audio(session_id: str, part_id: str, prompt: str, chunks: list[bytes]) -> None:
    """Store a part uploaded by the browser as one or more webm clips."""
    pcm = b"".join(decoded for c in chunks if (decoded := _decode_pcm(c)) is not None)
    if not pcm:
        raise NoDecodableAudio("no clip in this part contained readable audio")
    audio_url = _put_audio(session_id, part_id, _pcm_to_wav_bytes(pcm))
    _record_part(session_id, part_id, prompt, audio_url)


def save_part_pcm(
    session_id: str, part_id: str, prompt: str, pcm: bytes, sample_rate: int
) -> None:
    """Store a part that arrives as raw PCM (the parked server-side recorder).

    Kept for `app/_parked_pipecat/`, which hands over decoded samples rather than
    webm. The live flow uploads webm and uses `save_part_audio`.
    """
    audio_url = _put_audio(session_id, part_id, _pcm_to_wav_bytes(pcm, sample_rate))
    _record_part(session_id, part_id, prompt, audio_url)


@asynccontextmanager
async def open_part_audio(session_id: str, part_id: str) -> AsyncIterator[Path]:
    """Yield a LOCAL path to a part's audio, fetched from Blob into a temp file.

    Callers keep working with a plain `Path` and never learn the bytes live in
    Blob. The download is a network round-trip, so it runs off the event loop.
    """
    with connect() as conn:
        row = conn.execute(
            "SELECT audio_url FROM parts WHERE session_id = %s AND part_id = %s",
            (session_id, part_id),
        ).fetchone()
    if row is None:
        raise FileNotFoundError(f"no stored audio for {session_id}/{part_id}")

    def _download() -> bytes:
        return blob.get(row["audio_url"], access="private", token=BLOB_READ_WRITE_TOKEN).content

    data = await asyncio.to_thread(_download)
    with TemporaryDirectory() as tmp:
        path = Path(tmp) / f"{part_id}.wav"
        path.write_bytes(data)
        yield path


def list_parts(session_id: str) -> list[dict]:
    """The parts of a session, in order — id and prompt only. The audio itself is
    fetched separately via `open_part_audio`."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT part_id, prompt FROM parts WHERE session_id = %s ORDER BY part_id",
            (session_id,),
        ).fetchall()
    return list(rows)


# --- results (placement) ------------------------------------------------------


def evidence_hash(evidence: list[dict]) -> str:
    return hashlib.sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()


def save_result(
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
    with connect() as conn:
        conn.execute(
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
        conn.execute(
            "UPDATE sessions SET status = %s WHERE id = %s",
            ("held" if held else "released", session_id),
        )


def get_result(session_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM results WHERE session_id = %s", (session_id,)
        ).fetchone()
    if row is None:
        return None
    # jsonb columns come back as Python objects already; timestamps as datetimes.
    row["created_at"] = row["created_at"].isoformat()
    return row


def list_held() -> list[dict]:
    """The human-review queue (spec §6)."""
    with connect() as conn:
        rows = conn.execute(
            """SELECT r.session_id, r.created_at, r.hold_reasons, s.candidate
               FROM results r JOIN sessions s ON s.id = r.session_id
               WHERE r.held ORDER BY r.created_at DESC"""
        ).fetchall()
    return [
        {
            "session_id": row["session_id"],
            "created_at": row["created_at"].isoformat(),
            "hold_reasons": row["hold_reasons"],
            "candidate": row["candidate"],
        }
        for row in rows
    ]


# --- reviews (practice) -------------------------------------------------------


def save_review(session_id: str, *, transcript: str, features: dict, coaching: dict) -> None:
    with connect() as conn:
        conn.execute(
            """INSERT INTO reviews (session_id, created_at, transcript, features, coaching)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 transcript = excluded.transcript,
                 features = excluded.features,
                 coaching = excluded.coaching""",
            (session_id, _now(), transcript, Jsonb(features), Jsonb(coaching)),
        )
        conn.execute("UPDATE sessions SET status = %s WHERE id = %s", ("reviewed", session_id))


def get_review(session_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM reviews WHERE session_id = %s", (session_id,)
        ).fetchone()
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

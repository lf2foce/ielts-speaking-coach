"""Session storage and the traceability file (spec §8).

Every released result records the rubric and mapping versions, the grader model
and prompt version, a hash of the evidence pack, the computed features, both
graders' cited evidence, and the hold decision with its reasons. Without that,
a challenged score can't be defended — so it's written on the same path that
writes the score, not as an afterthought.

SQLite keeps v1 dependency-free. The audio-retention job (§8: raw audio deleted
per policy, default 90 days) is NOT implemented yet — see `purge_expired_audio`.
"""

from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
import subprocess
import tempfile
import wave
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from app.config import DB_PATH, STORAGE_DIR

logger = logging.getLogger(__name__)

AUDIO_DIR = STORAGE_DIR / "audio"

SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    candidate_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'collecting',
    -- 'placement' is the five-part test that decides a class; 'practice' is a
    -- free conversation that decides nothing. They are stored together but must
    -- never be confused: a practice session is coached, never banded.
    mode TEXT NOT NULL DEFAULT 'placement'
);

CREATE TABLE IF NOT EXISTS parts (
    session_id TEXT NOT NULL,
    part_id TEXT NOT NULL,
    prompt TEXT NOT NULL,
    audio_path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (session_id, part_id)
);

-- Coaching feedback from a practice conversation. Deliberately a separate table
-- from `results`: that one holds scores that place a student, this one holds
-- advice that places nobody. Keeping them apart means a practice session can
-- never be mistaken for a placement.
CREATE TABLE IF NOT EXISTS reviews (
    session_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    transcript TEXT NOT NULL,
    features_json TEXT NOT NULL,
    coaching_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS results (
    session_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    evidence_hash TEXT NOT NULL,
    rubric_version TEXT NOT NULL,
    mapping_table_version TEXT NOT NULL,
    grader_model TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    evidence_json TEXT NOT NULL,
    pathways_json TEXT NOT NULL,
    ielts_json TEXT NOT NULL,
    feedback_json TEXT NOT NULL,
    held INTEGER NOT NULL,
    hold_reasons_json TEXT NOT NULL
);
"""


def init() -> None:
    STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    with connect() as conn:
        conn.executescript(SCHEMA)
        _migrate(conn)


def _migrate(conn: sqlite3.Connection) -> None:
    """Bring an existing database up to the current schema.

    `CREATE TABLE IF NOT EXISTS` does nothing to a table that already exists, so
    a column added later never lands on a database created before it. Sessions
    written before `mode` existed were all placement tests, which is what the
    default records.
    """
    columns = {row["name"] for row in conn.execute("PRAGMA table_info(sessions)")}
    if "mode" not in columns:
        conn.execute("ALTER TABLE sessions ADD COLUMN mode TEXT NOT NULL DEFAULT 'placement'")
        logger.info("Migrated sessions table: added `mode`")


@contextmanager
def connect():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_session(session_id: str, candidate: dict, mode: str = "placement") -> None:
    with connect() as conn:
        conn.execute(
            """INSERT INTO sessions (id, created_at, candidate_json, status, mode)
               VALUES (?, ?, ?, ?, ?)""",
            (session_id, _now(), json.dumps(candidate), "collecting", mode),
        )


def save_review(
    session_id: str, *, transcript: str, features: dict, coaching: dict
) -> None:
    """Store the coaching feedback from a practice conversation."""
    with connect() as conn:
        conn.execute(
            """INSERT INTO reviews (session_id, created_at, transcript, features_json, coaching_json)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 transcript = excluded.transcript,
                 features_json = excluded.features_json,
                 coaching_json = excluded.coaching_json""",
            (session_id, _now(), transcript, json.dumps(features), json.dumps(coaching)),
        )
        conn.execute("UPDATE sessions SET status = ? WHERE id = ?", ("reviewed", session_id))


def get_review(session_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM reviews WHERE session_id = ?", (session_id,)
        ).fetchone()
    if row is None:
        return None
    review = dict(row)
    review["features"] = json.loads(review.pop("features_json"))
    review["coaching"] = json.loads(review.pop("coaching_json"))
    return review


def session_exists(session_id: str) -> bool:
    with connect() as conn:
        row = conn.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,)).fetchone()
    return row is not None


SAMPLE_RATE = 16_000


class NoDecodableAudio(Exception):
    """Every clip in the part was empty or undecodable."""


def _decode_pcm(chunk: bytes, tmp_dir: Path, index: int) -> bytes | None:
    """Decode one clip to raw 16 kHz mono PCM. Returns None if it can't be read.

    Clips are decoded one at a time, on purpose. A candidate who taps "Done" the
    instant a question ends leaves MediaRecorder with a container header and no
    audio frames — ffmpeg can't decode that, and joining it in one pass with the
    good clips takes the whole part down with it. Isolating each clip means one
    unusable answer costs that answer, not the part.
    """
    source = tmp_dir / f"{index}.webm"
    source.write_bytes(chunk)
    decoded = tmp_dir / f"{index}.pcm"

    result = subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", str(source),
            "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "s16le",
            str(decoded),
        ],
        capture_output=True,
        check=False,  # a bad clip is expected; we handle it below, not by raising
    )
    if result.returncode != 0 or not decoded.exists():
        logger.warning(
            "Dropping undecodable clip %s (%d bytes): %s",
            index, len(chunk), result.stderr.decode(errors="replace").strip()[:200],
        )
        return None

    pcm = decoded.read_bytes()
    return pcm or None


def _merge_to_wav(chunks: list[bytes], target: Path) -> None:
    """Join a part's clips into the single continuous turn the rubric scores.

    The PCM is concatenated here rather than by ffmpeg: its concat demuxer
    stream-copies Matroska headers and fails intermittently, and its concat
    filter takes the whole part down when any one input is unreadable.
    """
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        pcm = b"".join(
            decoded
            for i, chunk in enumerate(chunks)
            if (decoded := _decode_pcm(chunk, tmp_dir, i)) is not None
        )

    if not pcm:
        raise NoDecodableAudio("no clip in this part contained readable audio")

    with wave.open(str(target), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        wf.writeframes(pcm)


def save_part_pcm(
    session_id: str, part_id: str, prompt: str, pcm: bytes, sample_rate: int
) -> Path:
    """Store a part that arrives as raw PCM rather than as browser clips.

    Part 2 is captured server-side by the live examiner's pipeline, which hands
    over decoded samples — there is no webm to transcode. The result is written
    to the same place, in the same shape, as every uploaded part, so nothing
    downstream needs to know which path it came from.
    """
    session_dir = AUDIO_DIR / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    path = session_dir / f"{part_id}.wav"

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)

    _record_part(session_id, part_id, prompt, path)
    return path


def _record_part(session_id: str, part_id: str, prompt: str, path: Path) -> None:
    with connect() as conn:
        conn.execute(
            """INSERT INTO parts (session_id, part_id, prompt, audio_path, created_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(session_id, part_id) DO UPDATE SET
                 prompt = excluded.prompt,
                 audio_path = excluded.audio_path,
                 created_at = excluded.created_at""",
            (session_id, part_id, prompt, str(path), _now()),
        )


def save_part_audio(session_id: str, part_id: str, prompt: str, chunks: list[bytes]) -> Path:
    """Store a part uploaded by the browser as one or more webm clips."""
    session_dir = AUDIO_DIR / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    path = session_dir / f"{part_id}.wav"

    _merge_to_wav(chunks, path)

    _record_part(session_id, part_id, prompt, path)
    return path


def list_parts(session_id: str) -> list[dict]:
    with connect() as conn:
        rows = conn.execute(
            "SELECT part_id, prompt, audio_path FROM parts WHERE session_id = ? ORDER BY part_id",
            (session_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def evidence_hash(evidence: list[dict]) -> str:
    payload = json.dumps(evidence, sort_keys=True).encode()
    return hashlib.sha256(payload).hexdigest()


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
                 evidence_json, pathways_json, ielts_json, feedback_json,
                 held, hold_reasons_json
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(session_id) DO UPDATE SET
                 created_at = excluded.created_at,
                 evidence_hash = excluded.evidence_hash,
                 evidence_json = excluded.evidence_json,
                 pathways_json = excluded.pathways_json,
                 ielts_json = excluded.ielts_json,
                 feedback_json = excluded.feedback_json,
                 held = excluded.held,
                 hold_reasons_json = excluded.hold_reasons_json""",
            (
                session_id, _now(), evidence_hash(evidence), rubric_version,
                mapping_table_version, grader_model, prompt_version,
                json.dumps(evidence), json.dumps(pathways), json.dumps(ielts),
                json.dumps(feedback), int(held), json.dumps(hold_reasons),
            ),
        )
        conn.execute(
            "UPDATE sessions SET status = ? WHERE id = ?",
            ("held" if held else "released", session_id),
        )


def get_result(session_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM results WHERE session_id = ?", (session_id,)
        ).fetchone()
    if row is None:
        return None

    result = dict(row)
    for key in ("evidence_json", "pathways_json", "ielts_json", "feedback_json",
                "hold_reasons_json"):
        result[key.removesuffix("_json")] = json.loads(result.pop(key))
    result["held"] = bool(result["held"])
    return result


def list_held() -> list[dict]:
    """The human-review queue (spec §6)."""
    with connect() as conn:
        rows = conn.execute(
            """SELECT r.session_id, r.created_at, r.hold_reasons_json, s.candidate_json
               FROM results r JOIN sessions s ON s.id = r.session_id
               WHERE r.held = 1 ORDER BY r.created_at DESC"""
        ).fetchall()
    return [
        {
            "session_id": row["session_id"],
            "created_at": row["created_at"],
            "hold_reasons": json.loads(row["hold_reasons_json"]),
            "candidate": json.loads(row["candidate_json"]),
        }
        for row in rows
    ]


def purge_expired_audio(retention_days: int = 90) -> int:
    """NOT IMPLEMENTED. Spec §8 requires raw audio to be auto-deleted on a
    retention policy (default 90 days) while scores and transcripts are kept.
    Wire this to a scheduled job before going to production — until then, audio
    accumulates in `storage/audio/` indefinitely."""
    raise NotImplementedError("audio retention policy is not implemented yet")

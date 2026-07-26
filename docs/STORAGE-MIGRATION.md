# Storage migration: SQLite + local files → Neon + Vercel Blob

**Status: built and verified end-to-end** against real Neon + Vercel Blob (private
store) + PyAV — create session, decode a browser clip, store it, read it back,
measure it, score/coach, persist, all through the API. The notes below are how it
was done and why; they double as the map for the next person changing it.

What actually shipped, versus the plan:
- **Database:** Neon Postgres via `psycopg` (sync). `jsonb` columns (no manual
  json dumps/loads), real `boolean` and `timestamptz`.
- **Audio:** Vercel Blob, **private** store — student audio is PII, so no public
  URLs. Written with the official `vercel` Python SDK (`access="private"`), read
  back through `open_part_audio` into a temp file.
- **Decoding:** **PyAV**, not ffmpeg — the codecs ship inside the wheel, so there
  is no ffmpeg binary and no Docker. `gemini` and `audio_features` both had their
  own ffmpeg calls removed; only `storage._decode_pcm` decodes now, in pure
  Python.

The rest of this doc is the original plan, kept because the *reasoning* still
explains the shape of the code.

Target stack: **Neon** (Postgres) for the database, **Vercel Blob** for audio,
**Vercel** for both web and API. Once storage is external the API is stateless,
so the platform choice stops mattering — Vercel is picked only to keep everything
in one place.

---

## The honest scope

Not "rewrite the app," but not literally one file either. Three things change; the
rest doesn't.

| Changes | Doesn't change |
|---|---|
| `storage.py` — DB calls, audio read/write | `audio_features.py`, `text_features.py` |
| the **audio-read seam** in `pipeline.py` and `main.py` (2 call sites) | `gemini.py`, the graders, `holds.py`, `feedback.py` |
| `config.py` — connection strings | the whole web app (it already talks to the API over HTTP) |

The seam is the part that isn't in `storage.py`, and it's the one worth
understanding before starting (§3).

---

## 1. Database: SQLite → Neon (Postgres)

`storage.py` is the only file that touches the DB, so the SQL lives in one place.
The schema is already portable; these are the specific edits.

**Connection.** Replace the `sqlite3` `connect()` context manager with a Postgres
one. Use Neon's **pooled** connection string (the `-pooler` host) — a serverless
or multi-worker API opens and drops connections constantly, and the un-pooled
endpoint runs out. Driver: `psycopg` (v3) is the least-friction choice.

**Placeholders.** `?` → `%s`. Every `conn.execute(sql, (...))` in the file.

**`ON CONFLICT … DO UPDATE SET … excluded.x`** — already Postgres syntax, works
unchanged. (This was written portable on purpose.)

**Booleans.** `held` is stored as `int(held)` for SQLite. Postgres has a real
`boolean` — drop the `int()` cast and the `bool()` re-cast in `get_result`.

**JSON.** The `*_json` columns are `TEXT` with `json.dumps`. Keep that (simplest),
or switch to `JSONB` and drop the manual dumps/loads. Not required; `JSONB` only
earns its keep if you later want to query inside the blobs.

**Schema creation.** `executescript` → run each `CREATE TABLE` statement, or let
`psycopg` execute the multi-statement string. Better: use one real migration
tool, or just run the DDL once by hand against Neon — the app shouldn't be
creating tables on every boot in production.

**`_migrate()`** uses `PRAGMA table_info`. Postgres equivalent is
`information_schema.columns`. But once there's a real migration step, this ad-hoc
migrator can retire.

**Sync vs async — a real decision, documented not hidden.** The storage functions
are synchronous today, called directly from async endpoints. With SQLite that's
free (microseconds, local). With Postgres over the network each call is tens of
milliseconds, and a network hiccup blocks the event loop for the whole process.

- **Pragmatic (fits this scale):** keep storage sync with `psycopg`. A language
  centre runs a handful of concurrent tests; brief blocking on small queries is
  fine, and the change stays inside `storage.py`. The heavy work (Gemini) is
  already async and unaffected.
- **Correct under real concurrency:** make storage async with `asyncpg`. Call
  sites gain `await` (~10-15 spots across `main.py` and `pipeline.py`).
  Mechanical, but it ripples beyond `storage.py`.

Start pragmatic. Move to async only if load actually shows up — and it's an
isolated change when it does, because the SQL is all in one file.

---

## 2. Audio: local WAV → Vercel Blob

**Write side (easy).** Three functions write audio today:
`save_part_audio` (browser clips → merged WAV), `save_part_pcm` (Part 2's
server-side PCM), and the merge helpers. They currently write a WAV to
`AUDIO_DIR/{session}/{part}.wav` and store that local path in `parts.audio_path`.

The decode-and-merge logic (`_merge_to_wav`, `_decode_pcm`) still runs the same —
it produces WAV *bytes*. The only change: instead of writing those bytes to a
local path, `put` them to Blob and store the returned **Blob URL** in
`parts.audio_path`. ffmpeg still needs a local temp file to decode *into* during
the merge; that's fine, it's a throwaway `TemporaryDirectory` that never has to
persist.

**Read side — this is the seam (§3).**

Vercel Blob's Python usage is via its HTTP API (`put`, and reads over the returned
URL) or the `vercel_blob` package. Confirm the exact call when building — don't
copy a signature from memory.

---

## 3. The audio-read seam — the one bit outside `storage.py`

Today, two places read a part's audio, and both assume a **local file path**:

```python
# pipeline.py :: _build_part_evidence
audio_path = Path(part["audio_path"])          # ← a local path today
audio       = audio_features.extract(audio_path)
transcript  = await gemini.transcribe(audio_path)

# main.py :: review_practice
audio_path = Path(conversation["audio_path"])  # ← same assumption
```

When `audio_path` becomes a Blob URL, `Path(url)` is meaningless. `audio_features`
and `gemini` still need a real file on disk to run ffmpeg on — and they *should
keep* taking a `Path`, because there's nothing wrong with them.

So the fix is a single new helper in `storage.py` that hides the download:

```python
@asynccontextmanager
async def open_part_audio(session_id: str, part_id: str) -> AsyncIterator[Path]:
    """Yield a LOCAL path to a part's audio, fetching it from Blob into a temp
    file and cleaning up after. Callers keep working with a plain Path and never
    learn where the bytes actually live."""
    url = _lookup_audio_url(session_id, part_id)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"{part_id}.wav"
        path.write_bytes(await _download(url))
        yield path
```

Then the two call sites change from `Path(part["audio_path"])` to:

```python
async with storage.open_part_audio(session_id, part["part_id"]) as audio_path:
    audio      = await asyncio.to_thread(audio_features.extract, audio_path)
    transcript = await gemini.transcribe(audio_path)
    ...
```

That's the whole ripple: two `with` blocks. `audio_features`, `gemini`, and the
graders never learn the audio came from Blob. **This is why it's *almost* one
module** — the download has to be triggered from where the audio is used, and
that's the pipeline, not storage.

(A local-disk fallback keeps dev simple: if `audio_path` is a real file, yield it
directly and skip the download. Then the same code runs both locally and in
production.)

---

## 4. Credentials needed

Set in Vercel's environment (never in the repo):

- **`DATABASE_URL`** — Neon's **pooled** connection string
  (`postgres://…@…-pooler.neon.tech/…`)
- **`BLOB_READ_WRITE_TOKEN`** — Vercel Blob auto-injects this on Vercel; set it by
  hand for local dev against the same store
- **`GOOGLE_API_KEY`** — unchanged
- **`ALLOWED_ORIGINS`** — the deployed web origin (already in place)

`STORAGE_DIR`, the Dockerfile's `/var/data`, and the Render disk in `render.yaml`
all become irrelevant once this lands — remove them then, not before.

---

## 5. A free win: retention finally works

`purge_expired_audio()` raises `NotImplementedError` today because sweeping a
local directory is fiddly and easy to get wrong. Against Blob it's
straightforward: list objects (or `parts` rows) older than the retention window,
delete the blobs, null out `audio_path`, keep the transcripts and scores. Spec §8
wants exactly this — implement it as part of the migration, on a Vercel Cron.

---

## 6. Order of operations

1. Provision Neon; run the DDL once against it.
2. Provision a Vercel Blob store.
3. Rewrite `storage.py`: Postgres connection + `%s` placeholders; `put` to Blob on
   write; add `open_part_audio`.
4. Change the two read sites in `pipeline.py` and `main.py` to the context
   manager.
5. Implement `purge_expired_audio` against Blob; wire a Vercel Cron.
6. Delete the now-dead disk config (`STORAGE_DIR`, Dockerfile `/var/data`,
   `render.yaml`).
7. Verify end to end against the deployed stack — the same Playwright walkthrough
   in `scratchpad`, pointed at the deployed URLs.

Existing local dev data (SQLite + WAVs in `api/storage/`) does not migrate. It's
throwaway test data; production starts clean.

---

## What does NOT change, and why that's the point

The whole reason this is contained: **the measure/judge/gate architecture never
touches storage.** `audio_features`, `text_features`, the two graders, `holds`,
`feedback` all work on data handed to them — they don't know or care where it came
from. Swapping the floor out from under them is invisible to them by design. That
was true when it was SQLite, and it's what makes this migration a change to the
plumbing rather than to the building.

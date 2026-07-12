# TOTAL Speaking Placement

A voice placement test: the candidate speaks through five short parts, the
recordings are scored against two rubrics independently, and anything the two
graders disagree about goes to a human instead of being released.

```
web/    Next.js — the test itself (records each part, shows the result)
api/    FastAPI — evidence pack, dual-grader scoring, hold queue      ← must be running
bot/    Pipecat + Gemini Live — a conversational examiner. NOT wired into the
        test right now; kept for Part 2 (see "Known gaps").
docs/   The marking spec and the wireframes the flow is built from
```

## Running it

Two services, two terminals. **Both must be up** — without the API the test
still records, but it can't be scored.

```bash
# Terminal 1 — scoring service (leave it running)
cd api
uv sync                 # first time only
cp .env.example .env    # first time only, then paste your Google API key in
uv run uvicorn app.main:app --port 8000

# Terminal 2 — the test
cd web
pnpm install            # first time only
pnpm dev                # → http://localhost:3000
```

Open <http://localhost:3000> and allow microphone access.

Requires `ffmpeg` on PATH (`brew install ffmpeg`) — the browser records
webm/opus, which neither Gemini nor the feature extractor can read directly.

### Useful endpoints

- <http://localhost:8000/docs> — API explorer
- <http://localhost:8000/review-queue> — sessions held for a human
- `GET /sessions/{id}/result` — the full result, including the evidence pack
  each grader saw and the evidence it cited

Recordings and results are written to `api/storage/` (SQLite + WAV files).

## What actually happens when a candidate finishes

1. Each part's audio uploads as soon as that part ends, so a connection drop
   late in the test doesn't cost the earlier parts.
2. **Evidence pack** — the audio is measured in code (pause inventory, speech
   vs articulation rate, type-token ratio, filler ratio, SNR, clipping) and
   transcribed by Gemini. The measurements are deterministic on purpose: the
   graders may interpret them but may never contradict them.
3. **Two graders run independently** on the same evidence — Pathways (/25) and
   IELTS (0–9 across four criteria) — at temperature 0, each required to cite at
   least two named indicators with evidence for every score it gives.
4. **The gate** — if the two land in incompatible zones, if either reports low
   confidence, if a part is missing or too quiet, the result is **held** for a
   human rather than released.
5. **Feedback** is generated last, from the held/released scores, and cannot
   change them.

## Known gaps — read before trusting a score

**The rubrics are placeholders.** `api/app/rubrics/` contains stand-in text, not
the official Pathways rubric or IELTS band descriptors. The pipeline runs, but
**the numbers it produces are not valid for placement** until the real text is
dropped in. See `api/app/rubrics/README.md`.

**There is no acoustic pronunciation engine.** The pronunciation band comes from
Gemini listening by ear — no phoneme or prosody measurement. Every result is
therefore held for human confirmation. Wiring Azure Pronunciation Assessment or
Speechace is what makes automatic release possible.

**Pauses have no position class.** The fairness rule in the spec (§3) turns on
*where* a pause fell — planning an idea is not penalised, hunting for a word is.
That needs word-level timings, which Gemini transcription doesn't give. Pause
counts and durations are measured; the classification is left unset, and the
graders are explicitly forbidden from deducting for hesitation without it.
Adding a word-timestamped STT (Deepgram, Google STT) fills this in.

**Part 2 has nobody on the other side.** The candidate is asked to *ask* the
examiner questions — and nothing answers them. This is the one part that needs a
real conversational AI, which is what `bot/` is for; it just isn't connected yet.

**Audio is never deleted.** Spec §8 wants raw audio purged on a retention policy
(default 90 days). `storage.purge_expired_audio()` deliberately raises
`NotImplementedError` so this can't be forgotten.

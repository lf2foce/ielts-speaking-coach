# TOTAL Speaking Placement

Two ways to speak English into a microphone and get something useful back.

**The placement test.** Five short parts, then the recordings are scored twice —
independently, against two rubrics — with anything the graders disagree about held
for a human rather than released. It decides which class a student joins, so it is
built as a fairness instrument: measurements in code, judgement by two graders who
must cite them, and a gate that would rather hold a result than get one wrong.

**Practice.** Just talk to someone for a few minutes about whatever you like.
Nothing is scored and nothing is decided. Afterwards you get specific feedback:
the words that didn't land, the grammar to fix, what to work on next.

```
web/    Next.js — the test, the practice conversation, and the live audio
api/    FastAPI — scoring and coaching. Plain HTTP.   ← must be running
docs/   The marking spec, the architecture, and how to deploy it
```

The live conversations run **browser ↔ Gemini directly** over a WebSocket; the
audio never passes through `api/`, which only mints a token and receives the
recording afterwards. That is why the API deploys anywhere — and why the same
approach will work unchanged in a React Native app. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) §2.

## Running it

Two terminals. **Both must be up** — without the API the test still records, but
nothing can be scored and no conversation can happen.

```bash
# Terminal 1 — the API (leave it running)
cd api
uv sync                 # first time only
cp .env.example .env    # first time only, then fill in the keys (below)
uv run uvicorn app.main:app --port 8000

# Terminal 2 — the web app
cd web
pnpm install            # first time only
pnpm dev                # → http://localhost:3000
```

Open <http://localhost:3000> and allow microphone access. The welcome screen has
both doors: take the test, or go straight to `/practice`.

`api/.env` needs three things: `GOOGLE_API_KEY`, `DATABASE_URL` (Neon Postgres,
pooled), and `BLOB_READ_WRITE_TOKEN` (a **private** Vercel Blob store). No ffmpeg
and no local disk — audio decodes in-process (PyAV) and everything durable lives
in Neon + Blob.

### Useful endpoints

- <http://localhost:8000/docs> — API explorer
- <http://localhost:8000/review-queue> — placement results held for a human
- `GET /sessions/{id}/result` — the full result: the evidence pack each grader
  saw, and the evidence it cited for every score. Worth reading at least once —
  it's where you can tell whether a grader is reasoning or bluffing.

Records live in Neon Postgres; audio in a private Vercel Blob store. Nothing
durable is on the box.

## What happens when a candidate finishes the test

1. Each part uploads as soon as it ends, so a connection drop late in the test
   doesn't cost the earlier parts.
2. **Evidence pack** — the audio is measured in code (pauses, speech vs
   articulation rate, type-token ratio, filler ratio, SNR, clipping) and
   transcribed. The measurements are deterministic on purpose: the graders may
   interpret them, never contradict them.
3. **Two graders run independently** on the same evidence — Pathways (/25) and
   IELTS (0–9 across four criteria) — each required to cite at least two named
   indicators with evidence for every score it awards.
4. **The gate** holds the result if the two graders disagree, if either reports
   low confidence, or if a part is missing or unusable.
5. **Feedback** is generated last and cannot change the scores.

## Known gaps — read before trusting a score

**The rubrics are placeholders.** `api/app/rubrics/` holds stand-in text, not the
official Pathways rubric or IELTS band descriptors. The pipeline runs, but **its
numbers are not valid for placement** until the real text is dropped in. See
`api/app/rubrics/README.md`.

**There is no acoustic pronunciation engine.** The pronunciation band comes from
Gemini listening by ear — no phoneme or prosody measurement — so every result is
held for human confirmation. Wiring Azure Pronunciation Assessment or Speechace is
what makes automatic release possible.

**Pauses have no position class.** The spec's fairness rule (§3) turns on *where*
a pause fell: planning an idea is not penalised, hunting for a word is. That needs
word-level timings, which Gemini transcription doesn't give. Counts and durations
are measured; the classification is left unset, and the graders are explicitly
forbidden from deducting for hesitation without it.

**Audio is never deleted.** Spec §8 wants raw audio purged on a retention policy
(default 90 days). `storage.purge_expired_audio()` raises `NotImplementedError` so
this can't be quietly forgotten.

**Browser TTS reads the questions.** Voices differ per machine, so two candidates
hear the same question differently. Pre-render the question audio before this is
used for real placement.

## Deploying

Two deploys: **`web/` → Vercel**, **`api/` → any `uvicorn` host** (Fly, Railway,
Render, a VPS). The API is plain HTTP with no ffmpeg, no Docker, and no local disk
— records go to Neon, audio to a private Vercel Blob store — so it has no special
requirements. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

# Deployment

The API is **plain HTTP with no local state and no system binaries** — no ffmpeg,
no Docker, no disk. It runs on a bare Python runtime anywhere, Vercel included.
Everything durable lives off-box: **Neon** (Postgres) for records, **Vercel Blob**
(private) for audio.

Two design decisions bought that, and both are worth understanding before you
change anything.

---

## Decision 1 — the audio never touches the server

The live conversations (Part 2's examiner, the practice partner) run **browser ↔
Gemini Live over a WebSocket**. The server only mints a short-lived token
(`app/services/voice_token.py`) and takes delivery of the **recording** afterwards.

The alternative — and the one this project built first — put the server in the
middle of the audio: pipecat holding a **WebRTC** connection. It works, and it
imposed all of this:

| | Server-side WebRTC | Browser-direct (now) |
|---|---|---|
| Transport | WebRTC / **UDP** | WebSocket / **443** |
| Serverless | **impossible** — a call lives for minutes in memory | fine |
| Instances | **one** — ICE must reach the process that answered | any number |
| React Native | needs `react-native-webrtc` | a plain WebSocket |

The scoring and coaching are **post-hoc** — they read a file, not a stream — so
the server never needed the live audio. The WebRTC code is parked in
`api/app/_parked_pipecat/`, with the five things that would justify it (phone
practice and group classes are the realistic ones).

## Decision 2 — no ffmpeg binary, so no Docker

The browser records webm/opus, which neither Gemini nor the feature extractor can
read. The obvious fix is the ffmpeg *binary*, which managed Python runtimes don't
ship and won't let you install — which is what forced Docker.

Instead the app decodes with **PyAV**: the ffmpeg *libraries* ship inside the pip
wheel, so decoding happens in-process, in pure Python, with nothing to install.
Only `storage._decode_pcm` decodes; `gemini` and `audio_features` read the stored
16 kHz mono WAV directly. No ffmpeg on the host, no Dockerfile.

---

## Where the data lives

| | | |
|---|---|---|
| **Records** | Neon Postgres (`DATABASE_URL`, pooled endpoint) | sessions, parts, results, reviews |
| **Audio** | Vercel Blob, **private** store (`BLOB_READ_WRITE_TOKEN`) | one private WAV per part; PII, never a public URL |

Because both are off-box, the server is stateless — which is what lets it be
serverless, scale horizontally, and survive every deploy without losing a single
student's test. That last point is the whole reason this migration happened: on
local disk, every redeploy destroyed everything.

Neon's connection string must be the **pooled** (`-pooler`) host, or connections
run out under a serverless or multi-worker load.

---

## Deploying: two deploys, kept simple

The web app and the Python API deploy **separately** — and that's the deliberate
choice, not a compromise.

- **`web/` → Vercel.** A normal Next.js app; Clerk login lives here. Set
  `NEXT_PUBLIC_API_BASE` to the API's public URL.
- **`api/` → any host that runs `uvicorn`.** Fly.io, Railway, Render, a VPS —
  whatever. Now that the API is plain HTTP with no ffmpeg, no Docker, and no disk,
  it has *no special requirements*. `uvicorn app.main:app --port $PORT` is the
  whole story.

Why separate rather than one Vercel project with the Python API as a Function:

- **No folder restructure.** `web/` and `api/` stay independent siblings.
- **No unverified Vercel Python-function entry** — the one piece that was only
  provable at first deploy. Running `uvicorn` on a container host is boring and
  known.
- **Python can grow past serverless.** If phone practice or group classes land
  (see `api/app/_parked_pipecat/README.md`), those need a long-lived server, not a
  function — and the API is already on one. No migration when that day comes.

The cost is small: two dashboards, and CORS (the API must allow the web origin —
already env-driven). Clerk's JWT travels in the `Authorization` header, so
cross-origin between the two deploys is fine.

Environment variables:

| Where | Variable | |
|---|---|---|
| Vercel (web) | `NEXT_PUBLIC_API_BASE` | the API's public URL |
| Vercel (web) | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | public by design |
| Vercel (web) | `CLERK_SECRET_KEY` | server-only |
| API host | `GOOGLE_API_KEY` | |
| API host | `DATABASE_URL` | Neon, **pooled** |
| API host | `BLOB_READ_WRITE_TOKEN` | the private Blob store |
| API host | `ALLOWED_ORIGINS` | the deployed Vercel origin |

The API verifies Clerk's JWT statelessly against Clerk's public JWKS, so it needs
**no** Clerk secret — only the web side does.

### Health check

`GET /health` reports the things that make the app useless while still answering:

```json
{ "ok": true, "google_api_key": true, "database": true, "blob": true,
  "allowed_origins": ["https://…"] }
```

`database: false` or `blob: false` means it's up and useless; the startup logs say
so too, loudly.

### Before letting a student near it

- `/health` reports `google_api_key`, `database`, and `blob` all true
- A practice conversation connects and the model speaks
- Run one test, then **redeploy and reload the result** — it should still be there.
  (It will be: the data is in Neon + Blob, not on the box. But prove it with your
  own test, not a student's placement.)

---

## The one thing still deferred

**Retention.** `storage.purge_expired_audio()` still raises `NotImplementedError`.
Spec §8 wants raw audio purged on a policy (default 90 days) while scores and
transcripts are kept. Against Blob it's now straightforward — list `parts` older
than the window, `blob.delete` each `audio_url`, null the column — but it needs a
scheduled job (a Vercel Cron) to run it. Wire that before production; until then
audio accumulates in the Blob store.

# Deployment

Read this **before** picking a platform. The service has two constraints that
rule out most of the obvious choices, and both of them are cheap to design around
now and expensive to discover after you've built a pipeline around the wrong one.

---

## What the data actually lives in

| | Today | Why it's fine, for now |
|---|---|---|
| **Database** | SQLite — one file, `api/storage/sessions.db` | A placement test at one language centre is not a high-write workload. SQLite is a real database, not a toy. |
| **Audio** | WAV files on local disk, `api/storage/audio/{session}/` | ~1.5 MB per practice conversation; a full 5-part test is more like 10–20 MB. |

Both are **on the server's own disk**. That single fact drives everything below.

---

## Constraint 1 — this cannot be serverless

Not "shouldn't". **Cannot.**

Part 2 and practice mode are live WebRTC calls. The bot holds an open connection
and a Gemini Live session in process memory for the length of the conversation —
minutes. Serverless platforms end the process when the request returns, which is
the moment the conversation would begin.

Ruled out for `api/`: **Vercel Functions, AWS Lambda, Cloudflare Workers**, and
Cloud Run in its default request-scoped mode.

(`web/` is a normal Next.js app and is perfectly happy on Vercel. It's the client.)

## Constraint 2 — one instance, or sticky routing

`SmallWebRTCRequestHandler` is a **per-process** object. The browser first POSTs
its SDP offer, then PATCHes ICE candidates as they trickle in — and those PATCHes
must reach **the same process** that answered the offer. Two instances behind a
round-robin load balancer means ICE candidates land on a process that has never
heard of that peer connection, and the call quietly fails to connect.

So: **run one instance**, or configure sticky sessions. One instance is fine —
each conversation is one WebRTC peer connection and one Gemini session, and a
modest VM handles a language centre's concurrency without noticing.

## Constraint 3 — WebRTC needs UDP

`aiortc` carries media over UDP. A platform that only exposes HTTP/TCP will let
the handshake succeed and then never pass audio — the worst possible failure,
because it looks like it's working.

This rules out (or at minimum complicates, via a TURN server): **Render,
Railway**, and most HTTP-only PaaS.

---

## What to actually use

**`web/` → Vercel.** It's a static-ish Next.js client. Set
`NEXT_PUBLIC_API_BASE` to the API's public URL.

**`api/` → a long-lived container or VM with a persistent disk and inbound UDP.**

- **A plain VPS** (Hetzner, DigitalOcean) — full network control, a real disk,
  nothing to fight. The boring choice, and the right one to start with.
- **Fly.io** — supports UDP and persistent volumes; the easiest managed option
  that doesn't break WebRTC.

Whatever you pick, the disk holding `api/storage/` must **survive restarts**. On
ephemeral storage every restart silently destroys every recording and score.

Also required on the host:
- **ffmpeg** on `PATH` (browsers record webm/opus; nothing downstream reads it)
- `GOOGLE_API_KEY` in the environment
- CORS: add the deployed web origin to `allow_origins` in `app/main.py`

---

## When to outgrow SQLite and local files

Not yet — but know the tripwires. Move when **any** of these becomes true:

**You need more than one server.** SQLite is a file. Two instances means two
files, and sessions start vanishing depending on which one answered. This is the
first and most likely reason.

**The recordings must not be lost.** One disk, no backup. A student's test is
irreplaceable — they'd have to sit it again. If that's unacceptable, the audio
belongs in object storage (S3, R2) with its own durability, not on the same disk
as the process that writes it.

**Retention has to be enforced.** Spec §8 requires raw audio to be purged on a
policy (default 90 days) while scores and transcripts are kept.
`storage.purge_expired_audio()` deliberately raises `NotImplementedError` so this
can't be quietly forgotten. It's much easier to implement against object storage
with lifecycle rules than against a directory you have to sweep yourself.

The migration is small and the seams are already there: everything that touches
storage goes through `app/services/storage.py`. Swapping SQLite for Postgres and
the audio directory for S3 means rewriting that one module, not the app.

**Do not do it pre-emptively.** Postgres plus object storage is two more things
to run, two more things to break, and two more bills — for a test that a single
box serves comfortably. Start on the VPS. Move when one of the tripwires above
actually trips, and you'll know exactly which one and why.

# Deployment

The API is **plain HTTP**. It will run anywhere that runs a container: Render,
Fly.io, Cloud Run, a VPS, whatever you like.

That is not an accident, and it is worth understanding why — because the obvious
way to build the live conversations takes it away.

---

## The one design decision that made this easy

The live conversations (Part 2's examiner, the practice partner) run **browser ↔
Gemini Live over a WebSocket**. The audio never touches this server. It only:

1. mints a short-lived token so the browser can open that line
   (`app/services/voice_token.py`), and
2. receives the **recording** afterwards, like every other part.

The alternative — and the one this project built first — is to put the server in
the middle of the audio: pipecat holding a **WebRTC** connection, receiving the
stream, talking to Gemini on the browser's behalf. It works. It is also what
imposed all of this:

| | Server-side WebRTC | Browser-direct (now) |
|---|---|---|
| Transport | WebRTC / **UDP** | WebSocket / **443** |
| Serverless | **impossible** — a call lives for minutes in process memory | fine |
| Instances | **one** — ICE candidates must reach the process that answered the offer | any number |
| Render, Railway | **no** — HTTP only, no inbound UDP | yes |
| Image | ~650 MB (aiortc + ONNX runtime) | **~63 MB** |
| React Native | needs `react-native-webrtc` | a plain WebSocket |

Three deployment constraints and 600 MB — bought with a capability nothing in the
app was using. The scoring and the coaching are both **post-hoc**: they read a
file, not a stream. The server never needed to hear the conversation live.

The code is kept, unplugged, in `api/app/_parked_pipecat/`, with the five things
that would justify plugging it back in (phone practice and group classes are the
realistic ones). Read that before you assume you need it — the pause-taxonomy gap
in particular looks like it needs a live pipeline and does not.

---

## What the data lives in

| | Today | Why it's fine, for now |
|---|---|---|
| **Database** | SQLite — one file, `api/storage/sessions.db` | A placement test at one language centre is not a high-write workload. SQLite is a real database, not a toy. |
| **Audio** | WAV files on local disk, `api/storage/audio/{session}/` | ~1.5 MB per practice conversation; a full 5-part test is more like 10–20 MB. |

Both live **on the server's own disk**, and that is the one thing you still have
to be careful about.

## The disk must survive restarts

SQLite is not the risk. **Ephemeral storage is.**

"It's only lost on a restart" sounds tolerable until you count how often a
restart happens: every deploy, every crash, every platform migration, and — on a
free tier — every time the service idles out. So "only on a restart" means "every
time you ship".

And what's lost isn't rows. It's a student's test. There is no recovering it: no
audio, no transcript, no score. They have to come back and sit it again.

So: attach a **persistent disk / volume** for `api/storage/`, on whatever platform
you pick. On a VPS this is just the disk, and you get it for free.

---

## Deploying: API on Render, web on Vercel

The API goes up first — the web app needs its URL.

### 1. The API, on Render

Render reads [`render.yaml`](../render.yaml): **New → Blueprint**, point it at the
repo. Three things in that file are not defaults, and each one is a mistake
someone has already made:

**It builds from the Dockerfile, not Render's Python runtime.** The app needs
`ffmpeg` — every recording the browser makes is webm/opus, which neither Gemini
nor the feature extractor can read. Managed Python runtimes don't ship ffmpeg and
won't let you install it, so the app would deploy green and then 500 on the first
upload.

**It is on a paid plan, with a disk.** Not to be generous — a free instance has no
disk and spins down when idle, and *the disk is the whole point*. Without one,
every deploy and every idle timeout silently destroys every recording and every
score. A lost test is not lost data; it is a student who has to come back and sit
it again.

**`ALLOWED_ORIGINS` must be your Vercel URL.** Set it in the dashboard once you
have one (below). Leave it wrong and every call fails — and the browser reports it
as a CORS error, which sends you hunting for a CORS bug that isn't there.

Set `GOOGLE_API_KEY` in the dashboard (`sync: false` in the blueprint keeps it out
of the repo).

Then check `https://<your-api>.onrender.com/health`. It tells you the four things
that actually matter:

```json
{ "ok": true, "ffmpeg": true, "google_api_key": true,
  "storage_dir": "/var/data", "allowed_origins": ["https://…"] }
```

`ffmpeg: false` or `google_api_key: false` means the app is up and useless. The
startup logs say so too, loudly.

### 2. The web app, on Vercel

Import the repo, then:

- **Root Directory:** `web`
- **Environment variable:** `NEXT_PUBLIC_API_BASE` = `https://<your-api>.onrender.com`
  (no trailing slash)

Everything else is a normal Next.js build.

### 3. Close the loop

Go back to Render and set `ALLOWED_ORIGINS` to the Vercel URL Vercel just gave
you, then redeploy. The API has to be told who's allowed to call it, and it cannot
know that until the front end exists.

### What to check before letting a student near it

- `/health` reports `ffmpeg: true` and `google_api_key: true`
- A practice conversation connects and the model speaks
- **Redeploy, then load a previous result.** If it's gone, the disk isn't mounted,
  and you have just found that out with your own test rather than with someone's
  placement.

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

The migration is contained: the DB and audio writes are all in
`app/services/storage.py`, and the measure/judge/gate architecture never touches
storage, so it's invisible to the swap. It is *not* quite one file — the audio is
read back by `pipeline.py` and `main.py` via a local path, and that read path has
to learn to fetch from object storage — but it's plumbing, not the building.

**The full plan is written up:** [`STORAGE-MIGRATION.md`](./STORAGE-MIGRATION.md)
— target stack (Neon + Vercel Blob), the exact SQL edits, the audio-read seam,
the sync-vs-async decision, and the order of operations.

**Do not do it pre-emptively.** Postgres plus object storage is two more things
to run, two more things to break, and two more bills — for a test that a single
box serves comfortably. Start simple. Move when one of the tripwires above
actually trips, and you'll know exactly which one and why.

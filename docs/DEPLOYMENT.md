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

## What to actually use

**`web/` → Vercel.** A normal Next.js client. Set `NEXT_PUBLIC_API_BASE` to the
API's public URL.

**`api/` → anything with a persistent disk.** Render, Fly.io, Cloud Run with a
volume, or a plain VPS (Hetzner, DigitalOcean). No special networking needed.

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

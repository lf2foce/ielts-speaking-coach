# mobile/ — TOTAL Speaking on iOS

The same app as `web/`, on a phone. Same five-part placement test, same practice
conversation, same writing grader, same history, same teacher and manager views.

**It is not a second product.** It talks to the same `api/`, on the same
endpoints, with the same Clerk identity. There is no `/mobile/*` route and there
never should be — a session is a session whichever client created it
([`docs/IDENTITY-AND-TENANCY.md`](../docs/IDENTITY-AND-TENANCY.md) §7). If a
response shape here disagrees with `web/src/lib/api.ts`, one of the two is wrong.

```
App.tsx              Clerk → gate → sign-in sheet → navigator
src/api/             the endpoints (total.ts) and the fetch plumbing (client.ts)
src/auth/            Clerk bridge, guest→account claim, the sign-in sheet
src/audio/           the microphone, the audio session, question read-aloud
src/gemini-live/     the phone's own WebSocket to Gemini
src/screens/         one file per web page, plus the steps of the test
src/components/      Shell (the design system), MicOrb, MicGate, PartAudio
```

## Running it

The API must be up. Everything else is `pnpm`.

```bash
cd api && uv run uvicorn app.main:app --port 8000   # terminal 1

cd mobile
pnpm install                 # first time only
cp .env.example .env         # then fill in — see below
pnpm ios                     # builds the native app and launches the simulator
```

**`pnpm ios`, not `expo start`.** This app cannot run in Expo Go: it uses
`react-native-audio-api`, a native module, so it needs a development build. The
first `pnpm ios` runs `expo prebuild` and a full Xcode build — several minutes.
After that, `pnpm start` attaches to the build you already have.

`.env` needs two values, both documented in `.env.example`. The Clerk key must be
the **same instance** the web app uses, or the two won't see each other's
accounts. On a physical device `EXPO_PUBLIC_API_BASE=http://localhost:8000` points
at the *phone*, not your Mac — use the LAN address.

## The three things that are genuinely different from the web

Everything else is a faithful port. These three are not, and each is a decision
rather than an omission.

### 1. One microphone does both jobs

In the browser the mic stream is forked: one copy goes to Gemini through an
AudioWorklet, a second into a `MediaRecorder` to become the evidence.

A phone gives you one recorder that does both itself — `enableFileOutput()` writes
the WAV natively while `onAudioReady()` hands the same frames to JavaScript
(`src/audio/mic.ts`). So the recording that gets scored and the audio the model
hears come from a single capture: they cannot drift apart, and no audio is held in
JS memory to build the file. It also means **only one thing may hold the mic at a
time**, which is why `mic` is a module singleton and not something screens
instantiate.

The WAV is written at 16 kHz mono 16-bit — exactly what `api/`'s feature extractor
resamples everything to anyway, so nothing is lost and the upload is as small as it
can honestly be.

### 2. The live conversation is half-duplex

The web relies on `getUserMedia({echoCancellation: true})` to stop the model
hearing itself through the speakers. On a phone playing through the loudspeaker
there is no such guarantee — iOS offers hardware AEC through the voice-processing
input path, and whether the audio engine ends up on that path is not something this
app can assert. Get it wrong and the model hears itself, decides the user is
talking, interrupts itself, and the conversation collapses within seconds.

So while the model speaks, the mic is not forwarded (`HALF_DUPLEX` in
`src/gemini-live/audio.ts`). The cost is barge-in: the learner waits for the model
to finish. For an examiner deliberately tuned to let beginners think — 1.2 s of
silence before it takes a turn — that is a small loss.

**The recording is unaffected.** The WAV is written natively and never stops, so
the evidence is continuous whatever the model was allowed to hear.

Set `HALF_DUPLEX = false` once AEC is confirmed on the target devices, or for
headphone use.

### 3. The Gemini protocol is written out by hand

The web app uses `@google/genai`. That package pulls in `ws`,
`google-auth-library` and `protobufjs` — Node libraries Metro has to be argued into
resolving — to wrap what is, on this path, a WebSocket carrying JSON. So
`src/gemini-live/protocol.ts` sends the six messages we actually use, and nothing
else.

The shapes there were read off the official SDK's own output (v2.13.0,
`dist/web/index.mjs`), not off the docs. Two are easy to get wrong and fail in ways
that look like something else:

- the method is **`BidiGenerateContentConstrained`**, not `BidiGenerateContent`,
  whenever the credential is an ephemeral token;
- the token goes in **`access_token`**, not `key`.

Both mistakes produce a handshake rejection that reads like a bad key.

## Smaller departures, and why

| | Web | Phone |
|---|---|---|
| Sign-in | Clerk's hosted modal | an email-code sheet we own (`src/auth/SignInSheet.tsx`) — Clerk's Expo SDK has no hosted form, and offering *no* third-party login keeps App Store guideline 4.8 out of it |
| Guest id | `localStorage`, synchronous | SecureStore, async — so it is read into memory once at startup, or the first request would mint a *new* guest and the user's history would appear to vanish |
| Navigation | links on the welcome page | five tabs. The tab bar **hides during a test or a live conversation**: a candidate who taps another tab mid-sitting loses it |
| Private audio | `fetch` + blob URL into `<audio>` | download to a file with the auth headers, then play the file — a phone player cannot send an `Authorization` header (`src/components/PartAudio.tsx`) |
| Essay upload | `<input type="file">` | `expo-document-picker` |
| Question TTS | `speechSynthesis` | `expo-speech`. Same prototype crutch, same caveat: pre-render the question audio before this is used for a real placement |
| A recorded part | one clip | a *list* of clips — the native recorder may rotate its file mid-take, and the upload API already joins several clips into one part |

## What isn't done

- **No Android build has been attempted.** The code is platform-neutral and
  `app.json` configures Android, but every audio-session decision in
  `src/audio/session.ts` is expressed in iOS terms and Android's equivalents have
  not been checked.
- **Echo cancellation is unverified on device.** §2 above is the mitigation, not a
  fix. Confirm it on real hardware before turning `HALF_DUPLEX` off.
- **The question bank is a copy.** `src/content/question-bank.json` is byte-identical
  to `web/src/content/question-bank.json` because Next's bundler won't import JSON
  from outside its own project root. Change one and you must change the other, or
  two candidates sitting the same test on different devices get different questions.
- **No offline handling.** A test taken with no signal fails at upload. The web has
  the same gap; on a phone it is likelier to matter.
- **No app icon or splash screen.** Expo's defaults are in use.

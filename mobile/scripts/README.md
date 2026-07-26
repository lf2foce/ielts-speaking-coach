# scripts/ — the two things a type checker can't check

Everything else in this app is either checked by `tsc` or visible on screen the
first time you run it. These two are neither: they are pure functions on the
audio hot path whose output is bytes on a wire, and both fail *silently* when
they are wrong. A wrong byte order doesn't crash — the model just hears a
learner who sounds like a chipmunk. A missing field in the setup frame doesn't
crash — the handshake is rejected with something that reads like a bad API key.

So each is checked against an oracle rather than against an expectation.

```bash
pnpm verify        # both, ~10 seconds
```

## `check-audio-math.mjs`

`floatToPcm16Base64` and `downsample`, from `src/lib/base64.ts` and
`src/audio/mic.ts`.

The oracle for the encoder is **Node's own `Buffer`** — `writeInt16LE` plus
`toString("base64")` is the same transform, written by someone else. 46 cases,
including every length from 0 to 40 (so all three base64 padding remainders are
hit repeatedly), clipping beyond ±1, and a realistic 2048-frame callback.

The oracle for the resampler is **arithmetic**: 48 kHz → 16 kHz is exactly 3:1,
so the windowed average of `[0,1,2]` must be `1`. It also checks the awkward
44.1 kHz case for length and drift, that a DC signal survives unchanged (an
averaging filter that shifts DC is broken), and that the output peak never
exceeds the input's.

## `check-protocol.mjs`

`src/gemini-live/protocol.ts`, against **`@google/genai` itself**.

The app doesn't use that SDK — see the README's §3 for why — but it is the
reference implementation, so the test installs it, hands it a fake `WebSocket`,
asks it to connect with the same config, and diffs the frames it tries to send
against the ones we build. Endpoint, setup, `realtimeInput`, `clientContent`.
Then it feeds `parseServerMessage` the four shapes React Native can hand it
(string, `ArrayBuffer`, a typed-array view, and garbage).

**This test has already earned its place.** It caught a missing
`systemInstruction.role: "user"` — a field the docs don't mention, that the SDK
adds silently, and whose absence would have shipped.

One difference is normalised rather than failed on: the SDK's base URL ends in a
slash, so it emits `…googleapis.com//ws/…`. The server tolerates it; the
documented form has one slash, and that is what we send.

**Re-run this after upgrading `@google/genai`, or when a Live API change is
announced.** That is the whole point of keeping it.

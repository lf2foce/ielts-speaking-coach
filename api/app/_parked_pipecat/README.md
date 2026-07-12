# Parked — the server-side WebRTC implementation

This code **works**. It is not broken and it is not dead — it is *unplugged*, on
purpose, and this file explains when to plug it back in.

It ran the two live conversations (Part 2's examiner, and the practice partner)
server-side: browser ↔ **WebRTC** ↔ pipecat ↔ Gemini Live, with the audio flowing
through this service. It has been replaced by a browser-direct approach: browser
↔ **WebSocket** ↔ Gemini Live, with the server only minting a token
(`app/services/voice_token.py`) and receiving the recording afterwards.

## Why it was unplugged

Nothing this app currently does needs the audio *stream*. It only needs the
*recording* — the scoring and the coaching both happen afterwards, from a file.
And the moment you don't need the stream, holding it costs you a lot:

| | WebRTC (this code) | Browser-direct (now) |
|---|---|---|
| Transport | WebRTC / **UDP** | WebSocket / **443** |
| Deployable on Render, Cloud Run, serverless | **no** | yes |
| Instances | **one** (the ICE handler is per-process) | any number |
| Image | ~650 MB (aiortc, onnxruntime, Silero) | ~63 MB |
| React Native / iOS | needs `react-native-webrtc` | a plain WebSocket |

Three deployment constraints and 600 MB, bought with capability the app wasn't
using.

The argument that *nearly* saved it was turn-taking: a learner who pauses two
seconds to find a word gets cut off by an aggressive VAD, which is demoralising.
That looked like it needed pipecat's turn analyser. It doesn't — Gemini Live
exposes `end_of_speech_sensitivity` and `silence_duration_ms` directly, and the
browser sets them.

## When to plug it back in

Each of these genuinely needs the audio stream on the server, and none of them
can be done browser-direct. If one lands on the roadmap, come back here.

1. **Practice by phone.** A student calls a number instead of opening a laptop —
   a real want for a language centre. There is no browser in that call. Pipecat +
   a telephony transport (Twilio, Telnyx).
2. **Group classes.** Several learners and one AI teacher in one room. Pipecat's
   SmallWebRTC is peer-to-peer, one-to-one; this is the one thing **LiveKit**
   uniquely enables (an SFU). Pipecat can run on a LiveKit transport, so the
   pipeline code here would survive the switch.
3. **Correcting mid-sentence.** "Say 'through' again." That needs the server
   listening frame by frame, not reading a file afterwards.
4. **Tamper-proof recording.** Browser-direct trusts the client with the
   recording. For a placement test that already trusts the browser with Parts 1,
   3, 4 and 5, that is no new weakness — but if the test ever carries real stakes,
   server-side capture is the only version that cannot be faked.
5. **Not being married to Google.** Pipecat is provider- and transport-agnostic:
   swap Gemini Live for OpenAI Realtime, or for a cascade (Deepgram → an LLM →
   ElevenLabs) — and a cascade is what would give you word-level timings.

## What is NOT a reason to come back

**The pause-taxonomy gap.** The spec's fairness rule (§3) needs word-level
timestamps, and Gemini's transcription doesn't provide them — so it is tempting to
reach for a pipecat cascade with Deepgram in it.

Don't. The scoring is post-hoc: run Deepgram over the **stored WAV file**. Word
timings do not have to be produced in real time to be used, and reaching for a
live pipeline to get them would be paying the whole bill above for a batch job.

## Running it again

The dependency is optional, so it isn't installed by default:

```bash
uv sync --extra webrtc
```

Then move this package back to `app/realtime/`, restore the two routes in
`app/main.py` (`include_router`, and `close_connections()` in the lifespan), and
point the two components in `web/src/components/` back at `PipecatClient`. The
git history has the whole thing working, if that's easier than reassembling it.

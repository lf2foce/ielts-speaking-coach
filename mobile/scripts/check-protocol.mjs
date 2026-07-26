// The hand-rolled Gemini Live protocol, diffed against what `@google/genai`
// actually puts on the wire for the same configuration.
//
// The app doesn't ship that SDK — see README §3 — but it is the reference
// implementation, and this is the one part of the port with no type checker
// behind it. A wrong field name here produces a handshake rejection that reads
// like a bad API key, so the only honest check is to make the SDK show its own
// bytes and compare.
//
// It has already earned its keep: it caught a missing
// `systemInstruction.role: "user"`, a field the docs don't mention and the SDK
// adds silently.
import { transpile } from "./transpile.mjs";

const out = transpile();
const { liveEndpoint, setupMessage, realtimeAudioMessage, clientTextTurn, parseServerMessage } =
  await import(`${out}/gemini-live/protocol.js`);

const TOKEN = "auth_tokens/fake-ephemeral-token";
const MODEL = "gemini-2.5-flash-native-audio-preview-12-2025";
const SYSTEM = "You are the examiner.";
const VOICE = "Kore";
const SILENCE_MS = 1200;
const PREFIX_MS = 300;

let failures = 0;
const fail = (message) => {
  failures++;
  console.log("FAIL " + message);
};

// --- make the SDK talk to us instead of Google -------------------------------
const sent = [];
let openedUrl = null;

class CapturingWebSocket {
  static OPEN = 1;
  constructor(url) {
    openedUrl = url;
    this.readyState = 1;
    queueMicrotask(() => this.onopen?.());
  }
  send(data) {
    sent.push(data);
    // Answer the handshake, or `connect()` never resolves and the session's own
    // send methods stay out of reach.
    if (JSON.parse(data).setup) {
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) }));
    }
  }
  close() {
    this.onclose?.({});
  }
  addEventListener() {}
  removeEventListener() {}
}
globalThis.WebSocket = CapturingWebSocket;

// The `/web` entry point, deliberately: the default export resolves to the Node
// build under Node, which uses `ws` and would never touch the fake above.
const { GoogleGenAI, Modality, StartSensitivity, EndSensitivity } = await import(
  "@google/genai/web"
);

const ai = new GoogleGenAI({ apiKey: TOKEN, httpOptions: { apiVersion: "v1alpha" } });
const connecting = ai.live.connect({
  model: MODEL,
  config: {
    responseModalities: [Modality.AUDIO],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
    systemInstruction: SYSTEM,
    realtimeInputConfig: {
      automaticActivityDetection: {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        silenceDurationMs: SILENCE_MS,
        prefixPaddingMs: PREFIX_MS,
      },
    },
  },
  callbacks: { onopen() {}, onmessage() {}, onerror() {}, onclose() {} },
});
connecting.catch(() => {});
const session = await Promise.race([
  connecting,
  new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
]);

/** Report the first divergent path rather than a wall of JSON. */
function diff(mine, sdk, path = "") {
  if (mine === sdk) return null;
  const type = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);
  if (type(mine) !== type(sdk)) return `${path || "(root)"}: ${type(mine)} vs ${type(sdk)}`;
  if (Array.isArray(mine)) {
    if (mine.length !== sdk.length) return `${path}: length ${mine.length} vs ${sdk.length}`;
    for (let i = 0; i < mine.length; i++) {
      const d = diff(mine[i], sdk[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (type(mine) === "object") {
    for (const key of new Set([...Object.keys(mine), ...Object.keys(sdk)])) {
      if (!(key in mine)) return `${path}.${key}: MISSING on ours (sdk: ${JSON.stringify(sdk[key])})`;
      if (!(key in sdk)) return `${path}.${key}: EXTRA on ours (${JSON.stringify(mine[key])})`;
      const d = diff(mine[key], sdk[key], `${path}.${key}`);
      if (d) return d;
    }
    return null;
  }
  return `${path}: ${JSON.stringify(mine)} vs ${JSON.stringify(sdk)}`;
}

// --- 1. the endpoint ---------------------------------------------------------
// The SDK's base URL ends in "/", so it emits "…googleapis.com//ws/…". The
// server tolerates it; the documented form has one slash and that is what we
// send. Collapse the duplicate before comparing, and check everything else.
const normalise = (url) => decodeURIComponent(url).replace(/([^:])\/\//g, "$1/");
if (normalise(liveEndpoint(TOKEN)) !== normalise(openedUrl ?? "")) {
  fail(`endpoint\n  ours: ${normalise(liveEndpoint(TOKEN))}\n  sdk : ${normalise(openedUrl ?? "(never opened)")}`);
} else {
  console.log("endpoint       OK");
}

// A raw API key must take the OTHER method and query parameter.
if (!liveEndpoint("AIzaPlainKey").includes("GenerativeService.BidiGenerateContent?key=")) {
  fail("endpoint: a non-ephemeral key should use BidiGenerateContent?key=");
}

// --- 2. the setup frame ------------------------------------------------------
if (!sent[0]) {
  fail("setup: the SDK sent nothing — the capture is broken, not the port");
} else {
  const d = diff(
    JSON.parse(
      setupMessage({
        model: MODEL,
        systemInstruction: SYSTEM,
        voice: VOICE,
        silenceDurationMs: SILENCE_MS,
        prefixPaddingMs: PREFIX_MS,
      })
    ),
    JSON.parse(sent[0])
  );
  if (d) fail(`setup frame differs at ${d}\n  ours: ${sent[0]}\n  sdk : ${sent[0]}`);
  else console.log("setup frame    OK");
}

// --- 3. the two frames sent during a conversation ----------------------------
if (!session) {
  fail("session never resolved — realtimeInput and clientContent went unchecked");
} else {
  sent.length = 0;
  session.sendRealtimeInput({ audio: { data: "AAAA", mimeType: "audio/pcm;rate=16000" } });
  session.sendClientContent({
    turns: [{ role: "user", parts: [{ text: "hello" }] }],
    turnComplete: true,
  });

  const audioDiff = diff(JSON.parse(realtimeAudioMessage("AAAA", 16000)), JSON.parse(sent[0]));
  if (audioDiff) fail(`realtimeInput differs at ${audioDiff}\n  ours: ${realtimeAudioMessage("AAAA", 16000)}\n  sdk : ${sent[0]}`);
  else console.log("realtimeInput  OK");

  const turnDiff = diff(JSON.parse(clientTextTurn("hello")), JSON.parse(sent[1]));
  if (turnDiff) fail(`clientContent differs at ${turnDiff}\n  ours: ${clientTextTurn("hello")}\n  sdk : ${sent[1]}`);
  else console.log("clientContent  OK");
}

// --- 4. reading what comes back ----------------------------------------------
// React Native can hand `event.data` over as any of these, depending on
// `binaryType` and platform. All of them must parse; none may throw.
const frame = JSON.stringify({
  serverContent: {
    modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "QUJD" } }] },
  },
});
for (const [name, data] of [
  ["string", frame],
  ["ArrayBuffer", new TextEncoder().encode(frame).buffer],
  ["typed-array view", new TextEncoder().encode(frame)],
]) {
  if (parseServerMessage(data)?.serverContent?.modelTurn?.parts?.[0]?.inlineData?.data !== "QUJD") {
    fail(`parseServerMessage(${name})`);
  }
}
if (parseServerMessage("not json") !== null) fail("parseServerMessage should return null on garbage");
if (parseServerMessage(undefined) !== null) fail("parseServerMessage(undefined) should return null");
// Non-ASCII must survive: the practice partner is told to answer in English, but
// a learner's name is not necessarily ASCII and comes back in transcriptions.
const accented = JSON.stringify({ serverContent: { modelTurn: { parts: [{ text: "Nguyễn — café 😀" }] } } });
const decoded = parseServerMessage(new TextEncoder().encode(accented).buffer);
if (decoded?.serverContent?.modelTurn?.parts?.[0]?.text !== "Nguyễn — café 😀") {
  fail("parseServerMessage: UTF-8 above the ASCII range was mangled");
}
console.log("parseServer    OK  (string, ArrayBuffer, view, garbage, undefined, UTF-8)");

console.log(failures === 0 ? "\nPROTOCOL OK" : `\n${failures} FAILURES`);
process.exit(failures ? 1 : 0);

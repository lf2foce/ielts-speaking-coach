/** The Gemini Live wire protocol, by hand.
 *
 * The web app uses `@google/genai`. That package doesn't belong on a phone: it
 * pulls in `ws`, `google-auth-library` and `protobufjs` — Node libraries Metro
 * has to be argued into resolving — to wrap what is, on this path, a WebSocket
 * carrying JSON. Writing the six messages we actually use is smaller, has no
 * dependencies, and means nothing between this app and Gemini can surprise us.
 *
 * The shapes below are the ones the official SDK puts on the wire (v2.13.0,
 * `dist/web/index.mjs`), not a reading of the docs. Two of them are easy to get
 * wrong and fail in ways that look like something else:
 *
 * - The method is **BidiGenerateContentConstrained**, not `BidiGenerateContent`,
 *   whenever the credential is an ephemeral token. Using the wrong one gets a
 *   handshake rejection that reads like a bad key.
 * - The token goes in **`access_token`**, not `key`. Same symptom.
 */

/** Everything the SDK would have hidden, in one place. */
const BASE_URL = "wss://generativelanguage.googleapis.com";
const API_VERSION = "v1alpha"; // ephemeral tokens are only exposed here

export function liveEndpoint(token: string): string {
  // Ephemeral tokens (`auth_tokens/…`) use the Constrained method: the token
  // carries the config it was minted with, and the server enforces it.
  const method = token.startsWith("auth_tokens/")
    ? "BidiGenerateContentConstrained"
    : "BidiGenerateContent";
  const keyName = token.startsWith("auth_tokens/") ? "access_token" : "key";
  return `${BASE_URL}/ws/google.ai.generativelanguage.${API_VERSION}.GenerativeService.${method}?${keyName}=${encodeURIComponent(token)}`;
}

export interface SetupOptions {
  model: string;
  systemInstruction: string;
  voice: string;
  /** Voice-activity detection, tuned for learners. See `session.ts`. */
  silenceDurationMs: number;
  prefixPaddingMs: number;
}

/** The first frame. Nothing else may be sent until `setupComplete` comes back. */
export function setupMessage(options: SetupOptions): string {
  return JSON.stringify({
    setup: {
      // The SDK prefixes bare names; the server requires the full resource path.
      model: options.model.startsWith("models/") ? options.model : `models/${options.model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } },
        },
      },
      // `role: "user"` is not decoration — the SDK's own transformer adds it to
      // every Content it builds, including this one, and a system instruction
      // sent without a role is a Content the server has to guess at. Caught by
      // diffing this frame against the SDK's actual output rather than by
      // reading the docs, which don't mention it.
      systemInstruction: { parts: [{ text: options.systemInstruction }], role: "user" },
      realtimeInputConfig: {
        automaticActivityDetection: {
          startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
          endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
          silenceDurationMs: options.silenceDurationMs,
          prefixPaddingMs: options.prefixPaddingMs,
        },
      },
    },
  });
}

/** A chunk of the learner's microphone. */
export function realtimeAudioMessage(base64Pcm16: string, sampleRate: number): string {
  return JSON.stringify({
    realtimeInput: {
      audio: { data: base64Pcm16, mimeType: `audio/pcm;rate=${sampleRate}` },
    },
  });
}

/** A complete typed turn — used only to nudge the model into speaking first. */
export function clientTextTurn(text: string): string {
  return JSON.stringify({
    clientContent: {
      turns: [{ role: "user", parts: [{ text }] }],
      turnComplete: true,
    },
  });
}

// --- what comes back ---------------------------------------------------------

export interface LiveServerMessage {
  setupComplete?: Record<string, unknown>;
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] };
    turnComplete?: boolean;
    interrupted?: boolean;
    generationComplete?: boolean;
  };
  /** The server is about to drop the socket (session lifetime reached). */
  goAway?: { timeLeft?: string };
  error?: { message?: string };
}

/** Server frames arrive as binary containing JSON, not as text — so
 * `event.data` is an ArrayBuffer once `binaryType` is set, and has to be decoded
 * before parsing. React Native has no `Blob.text()`, which is the trap here.
 *
 * `TextDecoder` exists in an Expo app (its winter polyfills install one), but a
 * hand-rolled UTF-8 pass is the fallback rather than an exception: a decoder
 * that isn't there must not take the whole conversation with it.
 */
export function parseServerMessage(data: unknown): LiveServerMessage | null {
  let text: string;
  if (typeof data === "string") {
    text = data;
  } else if (data instanceof ArrayBuffer) {
    text = decodeUtf8(new Uint8Array(data));
  } else if (ArrayBuffer.isView(data)) {
    const view = data as ArrayBufferView;
    text = decodeUtf8(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  } else {
    return null;
  }

  try {
    return JSON.parse(text) as LiveServerMessage;
  } catch {
    return null;
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  // Minimal UTF-8 decoder. Only reached if the runtime has no TextDecoder;
  // the payload is JSON, so the surrogate handling below is all it needs.
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const byte = bytes[i++];
    if (byte < 0x80) {
      out += String.fromCharCode(byte);
    } else if (byte < 0xe0) {
      out += String.fromCharCode(((byte & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (byte < 0xf0) {
      out += String.fromCharCode(
        ((byte & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      );
    } else {
      const codePoint =
        (((byte & 0x07) << 18) |
          ((bytes[i++] & 0x3f) << 12) |
          ((bytes[i++] & 0x3f) << 6) |
          (bytes[i++] & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (codePoint >> 10), 0xdc00 + (codePoint & 0x3ff));
    }
  }
  return out;
}

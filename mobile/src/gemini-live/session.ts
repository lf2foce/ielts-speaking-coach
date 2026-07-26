import type { RecordedClip } from "../api/total";
import { fetchVoiceToken } from "../api/total";
import { TARGET_SAMPLE_RATE, mic } from "../audio/mic";
import { activateSession, configureVoiceSession, requestMicPermission } from "../audio/session";
import { HALF_DUPLEX, SpeakerPlayback, UNMUTE_DELAY_MS } from "./audio";
import {
  clientTextTurn,
  liveEndpoint,
  parseServerMessage,
  realtimeAudioMessage,
  setupMessage,
} from "./protocol";

export interface LiveHandlers {
  onOpen?: () => void;
  onBotSpeaking?: (speaking: boolean) => void;
  onUserSpeaking?: (speaking: boolean) => void;
  onClose?: () => void;
  onError?: (message: string) => void;
}

export interface LiveOptions {
  systemInstruction: string;
  /** Sent as the opening turn, so the model speaks first rather than waiting. */
  opening: string;
  voice?: string;
  /** Prefix for the WAV written alongside — the thing that actually gets scored. */
  fileNamePrefix?: string;
  handlers: LiveHandlers;
}

/** Tuned for learners, and this matters more than it looks. A beginner pauses to
 * hunt for a word — with a trigger-happy VAD the model cuts in on them
 * mid-thought, which is humiliating and teaches them to rush. Do not "fix" the
 * latency by tightening these. */
const SILENCE_DURATION_MS = 1200;
const PREFIX_PADDING_MS = 300;

/** A conversation with Gemini Live, straight from the phone.
 *
 * The audio never passes through our server — the phone holds the WebSocket and
 * does the talking. Our server only mints the token (the real key must never
 * reach a shipped app binary, where unlike a web bundle you cannot rotate it by
 * redeploying) and, afterwards, receives the recording.
 *
 * The recording is the other half. Gemini only *listens*; what gets scored is a
 * WAV of the learner's own microphone, uploaded exactly like every other part —
 * so the scoring pipeline never learns this part was a conversation.
 */
export class LiveConversation {
  private socket: WebSocket | null = null;
  private speaker = new SpeakerPlayback();
  private closed = false;
  private ready = false;
  /** Nothing may be sent before `setupComplete`; chunks captured in that window
   * are held rather than dropped, so the learner's first word survives. */
  private preSetupChunks: string[] = [];
  private micMuted = false;
  private unmuteTimer: ReturnType<typeof setTimeout> | null = null;
  private botSpeaking = false;
  private micStarted = false;

  async start({
    systemInstruction,
    opening,
    voice = "Kore",
    fileNamePrefix = "live",
    handlers,
  }: LiveOptions): Promise<void> {
    // Starting takes several awaits — permission, token, speaker, socket, mic —
    // and `stop()` can land in any of the gaps. React runs effects twice in
    // development, so it reliably does: the first instance is torn down while
    // it's still connecting. If `start()` ignores that, the abandoned instance
    // finishes connecting and starts talking — two sessions, both speaking, over
    // each other. So every await is followed by a check, and anything already
    // opened is closed on the way out.
    const granted = await requestMicPermission();
    if (this.closed) return;
    if (!granted) {
      handlers.onError?.(
        "We need your microphone for this part. Turn it on for TOTAL Speaking in Settings."
      );
      return;
    }

    configureVoiceSession();
    await activateSession();
    if (this.closed) return;

    let token: string;
    let model: string;
    try {
      ({ token, model } = await fetchVoiceToken());
    } catch {
      if (!this.closed) handlers.onError?.("We couldn't reach the voice service.");
      return;
    }
    if (this.closed) return;

    await this.speaker.start();
    if (this.closed) {
      this.speaker.stop();
      return;
    }

    // The ephemeral token goes in the URL. It is single-use and expires within a
    // minute, so a leaked one is worth nothing.
    const socket = new WebSocket(liveEndpoint(token));
    // Server frames are binary JSON. Without this they arrive as a Blob, and
    // React Native's Blob has no `.text()` — the messages would silently never
    // parse.
    socket.binaryType = "arraybuffer";
    this.socket = socket;

    socket.onopen = () => {
      if (this.closed) return;
      socket.send(
        setupMessage({
          model,
          systemInstruction,
          voice,
          silenceDurationMs: SILENCE_DURATION_MS,
          prefixPaddingMs: PREFIX_PADDING_MS,
        })
      );
    };

    socket.onmessage = (event) => {
      if (this.closed) return;
      const message = parseServerMessage(event.data);
      if (!message) return;

      if (message.setupComplete) {
        this.ready = true;
        handlers.onOpen?.();
        // Flush whatever the learner said while the handshake was in flight.
        for (const chunk of this.preSetupChunks) this.sendAudio(chunk);
        this.preSetupChunks = [];
        // Nudge the model into speaking first. Without this it waits, and the
        // learner stares at a silent screen wondering if it's broken.
        socket.send(clientTextTurn(opening));
        return;
      }

      if (message.error?.message) {
        handlers.onError?.(message.error.message);
        return;
      }

      this.handleServerContent(message, handlers);
    };

    socket.onerror = () => {
      if (!this.closed) handlers.onError?.("The connection failed.");
    };

    socket.onclose = () => {
      if (!this.closed) handlers.onClose?.();
    };

    // The mic starts last, and writes the WAV as it goes. Both outputs come from
    // this one capture, so the recording and what the model hears can never
    // disagree about what was said.
    try {
      await mic.start({
        fileNamePrefix,
        recordToFile: true,
        onChunk: (base64) => this.forwardToModel(base64),
      });
      this.micStarted = true;
    } catch (err) {
      if (!this.closed) {
        handlers.onError?.(
          err instanceof Error ? err.message : "We couldn't open your microphone."
        );
      }
      return;
    }

    if (this.closed) {
      // The mic opened after teardown — release it, or iOS keeps showing a
      // recording indicator for a conversation nobody is having.
      await this.stopInternals();
    }
  }

  private handleServerContent(
    message: ReturnType<typeof parseServerMessage>,
    handlers: LiveHandlers
  ): void {
    const content = message?.serverContent;
    if (!content) return;

    if (content.interrupted) {
      // The learner talked over the model. Drop the queued audio so it stops
      // like a person would, instead of finishing a sentence nobody is hearing.
      this.speaker.interrupt();
      this.setBotSpeaking(false, handlers);
      handlers.onUserSpeaking?.(true);
      return;
    }

    let spoke = false;
    for (const part of content.modelTurn?.parts ?? []) {
      const data = part.inlineData?.data;
      if (data && part.inlineData?.mimeType?.startsWith("audio/")) {
        this.speaker.play(data);
        spoke = true;
      }
    }
    if (spoke) {
      handlers.onUserSpeaking?.(false);
      this.setBotSpeaking(true, handlers);
    }

    if (content.turnComplete) this.setBotSpeaking(false, handlers);
  }

  /** The half-duplex gate. See `HALF_DUPLEX` in `audio.ts` for why it exists. */
  private setBotSpeaking(speaking: boolean, handlers: LiveHandlers): void {
    if (this.botSpeaking === speaking) return;
    this.botSpeaking = speaking;
    handlers.onBotSpeaking?.(speaking);

    if (!HALF_DUPLEX) return;
    if (this.unmuteTimer) {
      clearTimeout(this.unmuteTimer);
      this.unmuteTimer = null;
    }
    if (speaking) {
      this.micMuted = true;
    } else {
      // Wait out the speaker's decay and the last queued chunk before listening
      // again, or the model's own tail re-triggers its VAD the instant it stops.
      this.unmuteTimer = setTimeout(() => {
        this.micMuted = false;
        this.unmuteTimer = null;
      }, UNMUTE_DELAY_MS);
    }
  }

  private forwardToModel(base64: string): void {
    if (this.closed || this.micMuted) return;
    if (!this.ready) {
      // Bounded: ~4 s of audio. A handshake that never completes must not grow
      // this without limit.
      if (this.preSetupChunks.length < 32) this.preSetupChunks.push(base64);
      return;
    }
    this.sendAudio(base64);
  }

  private sendAudio(base64: string): void {
    if (this.socket?.readyState !== 1 /* OPEN */) return;
    try {
      this.socket.send(realtimeAudioMessage(base64, TARGET_SAMPLE_RATE));
    } catch {
      // A send on a socket the OS has already torn down. The next close event
      // tells the UI; there is nothing useful to do per-chunk.
    }
  }

  /** End the call and hand back the recording.
   *
   * The mic is stopped BEFORE the socket, so the WAV is flushed and closed while
   * the recorder still owns it — tearing the session down first has left a
   * truncated file. */
  async finish(): Promise<RecordedClip[]> {
    this.closed = true;
    return this.stopInternals();
  }

  /** Abandon the call, keeping nothing. */
  stop(): void {
    // Set first, so a `start()` still mid-flight sees it at its next await and
    // bails out instead of connecting into the void.
    this.closed = true;
    void this.stopInternals();
  }

  private async stopInternals(): Promise<RecordedClip[]> {
    if (this.unmuteTimer) {
      clearTimeout(this.unmuteTimer);
      this.unmuteTimer = null;
    }
    let clips: RecordedClip[] = [];
    if (this.micStarted) {
      this.micStarted = false;
      clips = await mic.stop().catch(() => []);
    }
    this.speaker.stop();
    try {
      this.socket?.close();
    } catch {
      // Already gone — the point was to make sure of it.
    }
    this.socket = null;
    return clips;
  }
}

"use client";

import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  MicCapture,
  SpeakerPlayback,
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from "./audio";
import { fetchVoiceToken } from "@/lib/api";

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
  /** Resolves the caller's identity headers (a Clerk bearer token, or the guest
   * id) for the token request — /voice-token requires an identity, guest or not. */
  authHeaders: () => Promise<Record<string, string>>;
  handlers: LiveHandlers;
}

/** A conversation with Gemini Live, straight from the browser.
 *
 * The audio never passes through our server — the browser holds the WebSocket
 * and does the talking. Our server only mints the token (the real key must never
 * reach client JavaScript) and, afterwards, receives the recording. That is what
 * lets the API stay plain HTTP: no UDP, no long-lived connections, no
 * single-instance requirement, and it works unchanged in React Native.
 */
export class LiveConversation {
  private session: Session | null = null;
  private mic = new MicCapture();
  private speaker = new SpeakerPlayback();
  private closed = false;

  /** The mic stream, exposed so the caller can record it. Gemini only listens;
   * what gets scored is the recording. */
  get micStream(): MediaStream | null {
    return this.mic.stream;
  }

  async start({ systemInstruction, opening, voice = "Kore", authHeaders, handlers }: LiveOptions) {
    // Starting takes four awaits — token, speaker, socket, mic — and `stop()`
    // can land in any of the gaps between them. React runs effects twice in
    // development, so it reliably does: the first instance is torn down while
    // it's still connecting.
    //
    // If `start()` ignores that, the abandoned instance finishes connecting
    // anyway and starts talking — two Gemini sessions, both speaking, over each
    // other. So every await is followed by a check, and anything already opened
    // is closed on the way out.
    const { token, model } = await fetchVoiceToken(await authHeaders());
    if (this.closed) return;

    // The ephemeral token is passed where the SDK expects an API key. It is
    // single-use and expires in a minute, so a leaked one is worth nothing.
    const ai = new GoogleGenAI({
      apiKey: token,
      httpOptions: { apiVersion: "v1alpha" },
    });

    await this.speaker.start();
    if (this.closed) {
      this.speaker.stop();
      return;
    }

    const session = await ai.live.connect({
      model,
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
        systemInstruction,
        realtimeInputConfig: {
          automaticActivityDetection: {
            // Tuned for learners, and this matters more than it looks. A beginner
            // pauses to hunt for a word — with a trigger-happy VAD the model cuts
            // in on them mid-thought, which is humiliating and teaches them to
            // rush. A low end-of-speech sensitivity plus a longer silence window
            // lets them think.
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
            silenceDurationMs: 1200,
            prefixPaddingMs: 300,
          },
        },
      },
      callbacks: {
        // Guarded too: a socket that opens after teardown must not drive the UI
        // of the instance that replaced it.
        onopen: () => !this.closed && handlers.onOpen?.(),
        onmessage: (message: LiveServerMessage) =>
          !this.closed && this.handleMessage(message, handlers),
        onerror: (e: ErrorEvent) =>
          !this.closed && handlers.onError?.(e.message || "The connection failed."),
        onclose: () => !this.closed && handlers.onClose?.(),
      },
    });

    if (this.closed) {
      session.close();
      this.speaker.stop();
      return;
    }
    this.session = session;

    await this.mic.start((pcm16) => {
      if (this.closed) return;
      this.session?.sendRealtimeInput({
        audio: { data: arrayBufferToBase64(pcm16), mimeType: "audio/pcm;rate=16000" },
      });
    });

    if (this.closed) {
      // getUserMedia succeeded after teardown — release the mic, or the browser
      // keeps showing a recording indicator for a conversation nobody is having.
      this.stopInternals();
      return;
    }

    // Nudge the model into speaking first. Without this it waits, and the learner
    // is left staring at a silent screen wondering if it's broken.
    this.session.sendClientContent({
      turns: [{ role: "user", parts: [{ text: opening }] }],
      turnComplete: true,
    });
  }

  private handleMessage(message: LiveServerMessage, handlers: LiveHandlers) {
    const content = message.serverContent;

    if (content?.interrupted) {
      // The learner talked over the model. Drop the queued audio so it stops
      // like a person would, instead of finishing a sentence nobody is hearing.
      this.speaker.interrupt();
      handlers.onBotSpeaking?.(false);
      handlers.onUserSpeaking?.(true);
      return;
    }

    const parts = content?.modelTurn?.parts ?? [];
    let spoke = false;
    for (const part of parts) {
      const data = part.inlineData?.data;
      if (data && part.inlineData?.mimeType?.startsWith("audio/")) {
        this.speaker.play(base64ToArrayBuffer(data));
        spoke = true;
      }
    }
    if (spoke) {
      handlers.onUserSpeaking?.(false);
      handlers.onBotSpeaking?.(true);
    }

    if (content?.turnComplete) handlers.onBotSpeaking?.(false);
  }

  stop(): void {
    // Set first, so a `start()` still mid-flight sees it at its next await and
    // bails out instead of connecting into the void.
    this.closed = true;
    this.stopInternals();
  }

  private stopInternals(): void {
    this.mic.stop();
    this.speaker.stop();
    try {
      this.session?.close();
    } catch {
      // Already gone — the point was to make sure of it.
    }
    this.session = null;
  }
}

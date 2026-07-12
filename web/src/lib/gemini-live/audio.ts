"use client";

/** Microphone in, speaker out, at the rates Gemini Live insists on.
 *
 * Both ends go through AudioWorklets (`public/audio-processors/`), not the
 * deprecated ScriptProcessorNode: worklets run on the audio thread, so a React
 * re-render or a garbage collection pause on the main thread can't drop frames
 * mid-sentence. The worklets themselves are lifted from a production voice app
 * — the playback one in particular has details that are easy to get wrong (it
 * primes a jitter buffer before starting, and fades out over 15ms when
 * interrupted rather than cutting, which is the difference between a natural
 * stop and an audible click). */

const CAPTURE_RATE = 16_000; // what Gemini Live accepts
const PLAYBACK_RATE = 24_000; // what Gemini Live emits

export class MicCapture {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;

  /** The raw mic stream, so the caller can also record it (the recording is
   * what gets scored — Gemini only listens). */
  stream: MediaStream | null = null;

  async start(onChunk: (pcm16: ArrayBuffer) => void): Promise<void> {
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true, // or the model hears itself through the speakers
        noiseSuppression: true,
      },
    });

    this.context = new AudioContext({ sampleRate: CAPTURE_RATE });
    await this.context.audioWorklet.addModule("/audio-processors/capture.worklet.js");

    this.source = this.context.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.context, "audio-capture-processor");

    this.node.port.onmessage = (event) => {
      if (event.data?.type !== "audio") return;
      onChunk(floatToPcm16(event.data.data as Float32Array));
    };

    this.source.connect(this.node);
    // Worklets only run while connected to the graph, but this one produces no
    // output — routing it to a silent gain keeps it alive without playing the
    // learner's own voice back at them.
    const silent = this.context.createGain();
    silent.gain.value = 0;
    this.node.connect(silent);
    silent.connect(this.context.destination);
  }

  stop(): void {
    this.node?.port.close();
    this.node?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.context?.close();
    this.node = null;
    this.source = null;
    this.stream = null;
    this.context = null;
  }
}

export class SpeakerPlayback {
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;

  async start(): Promise<void> {
    this.context = new AudioContext({ sampleRate: PLAYBACK_RATE });
    await this.context.audioWorklet.addModule("/audio-processors/playback.worklet.js");
    this.node = new AudioWorkletNode(this.context, "pcm-processor");
    this.node.connect(this.context.destination);
  }

  /** Queue a chunk of Gemini's 24 kHz PCM16. */
  play(pcm16: ArrayBuffer): void {
    this.node?.port.postMessage({ type: "audio", data: pcm16 }, [pcm16]);
  }

  /** The learner started talking over the model. Drop what's queued and fade the
   * current chunk out, so the model stops mid-word like a person would. */
  interrupt(): void {
    this.node?.port.postMessage("interrupt");
  }

  stop(): void {
    this.node?.disconnect();
    void this.context?.close();
    this.node = null;
    this.context = null;
  }
}

function floatToPcm16(input: Float32Array): ArrayBuffer {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const clamped = Math.max(-1, Math.min(1, input[i]));
    out[i] = clamped * 0x7fff;
  }
  return out.buffer;
}

export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  // Chunked: spreading a whole buffer into String.fromCharCode blows the call
  // stack once the recording gets long.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

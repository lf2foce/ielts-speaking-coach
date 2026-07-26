import {
  AudioRecorder,
  BitDepth,
  FileDirectory,
  FileFormat,
  FlacCompressionLevel,
  IOSAudioQuality,
} from "react-native-audio-api";

import { floatToPcm16Base64 } from "../lib/base64";
import type { RecordedClip } from "../api/total";

/** The microphone, and the one thing this app does differently from the web.
 *
 * In the browser the mic stream is *forked*: one copy is fed to Gemini through
 * an AudioWorklet, a second copy goes into a MediaRecorder to become the
 * evidence. Two consumers, one `MediaStream`.
 *
 * A phone gives you one recorder, and it does both itself: `enableFileOutput`
 * writes the WAV natively while `onAudioReady` hands the same frames to
 * JavaScript. So the recording that gets scored and the audio the model hears
 * come from a single capture — they cannot drift apart, and no audio has to be
 * held in JS memory to make the file (a two-minute Part 5 is several megabytes,
 * and a phone will kill the app for less).
 *
 * Only ONE of these may run at a time: there is one microphone, and a second
 * recorder started over the first fails silently on iOS and returns an empty
 * file. `Mic` is therefore a module singleton with a `busy` guard rather than
 * something each screen instantiates.
 */

/** What the evidence pipeline wants, and what Gemini Live accepts — so nothing
 * downstream ever resamples. */
export const TARGET_SAMPLE_RATE = 16_000;

/** ~128 ms of audio per callback at 16 kHz. Small enough that the model's turn
 * detection stays responsive, large enough that a JS frame drop doesn't cost a
 * syllable. */
const CALLBACK_BUFFER_SAMPLES = 2048;

/** 16 kHz mono 16-bit WAV — exactly the format `api/`'s feature extractor
 * resamples everything to anyway, so nothing is lost by recording it directly
 * and the upload is as small as it can honestly be. */
const WAV_PRESET = {
  sampleRate: TARGET_SAMPLE_RATE,
  bitRate: TARGET_SAMPLE_RATE * 16,
  bitDepth: BitDepth.Bit16,
  iosQuality: IOSAudioQuality.High,
  flacCompressionLevel: FlacCompressionLevel.L0, // unused for WAV
};

export interface MicStartOptions {
  /** Called with each chunk of captured audio, already base64 PCM16 at 16 kHz —
   * the exact payload Gemini Live's `realtimeInput` takes. Omit for the parts
   * that only record. */
  onChunk?: (base64Pcm16: string) => void;
  /** Write a WAV alongside. False only for the warm-up, which is a mic check and
   * is deliberately never stored as evidence. */
  recordToFile?: boolean;
  /** Distinguishes files in the cache directory; purely for debugging. */
  fileNamePrefix?: string;
}

class Mic {
  private recorder: AudioRecorder | null = null;
  private fileOutput = false;
  private startedAt = 0;

  get isRecording(): boolean {
    return this.recorder !== null;
  }

  async start(options: MicStartOptions = {}): Promise<void> {
    if (this.recorder) {
      throw new Error("The microphone is already in use.");
    }

    const recorder = new AudioRecorder();
    this.fileOutput = options.recordToFile ?? true;

    if (this.fileOutput) {
      const result = recorder.enableFileOutput({
        format: FileFormat.Wav,
        channelCount: 1,
        directory: FileDirectory.Cache, // never Document: recordings are transient
        fileNamePrefix: options.fileNamePrefix ?? "total",
        preset: WAV_PRESET,
      });
      if (result.status === "error") {
        throw new Error(`Couldn't prepare the recording: ${result.message}`);
      }
    }

    if (options.onChunk) {
      const emit = options.onChunk;
      recorder.onAudioReady({ sampleRate: TARGET_SAMPLE_RATE, bufferLength: CALLBACK_BUFFER_SAMPLES, channelCount: 1 }, (event) => {
        const buffer = event.buffer;
        // The requested rate is a PREFERENCE — the device may hand back its own
        // (48 kHz is common). Sending 48 kHz frames labelled 16 kHz makes the
        // model hear a slowed-down, unintelligible voice, so resample against
        // what actually arrived rather than what was asked for.
        const samples =
          buffer.sampleRate === TARGET_SAMPLE_RATE
            ? buffer.getChannelData(0)
            : downsample(buffer.getChannelData(0), buffer.sampleRate, TARGET_SAMPLE_RATE);
        emit(floatToPcm16Base64(samples));
      });
    }

    const started = await recorder.start();
    if (started.status === "error") {
      recorder.clearOnAudioReady();
      throw new Error(`Couldn't start recording: ${started.message}`);
    }

    this.recorder = recorder;
    this.startedAt = Date.now();
  }

  /** Used while a question is replayed, so the replayed audio isn't captured
   * into the candidate's own recording. */
  pause(): void {
    this.recorder?.pause();
  }

  resume(): void {
    this.recorder?.resume();
  }

  /** Stop, and hand back the recording. Returns an empty list when the mic was
   * running without file output (the warm-up).
   *
   * More than one clip means the recorder rotated its file mid-take. That maps
   * straight onto the upload API, which already accepts several clips for one
   * part and joins them server-side — so a rotation costs nothing.
   */
  async stop(): Promise<RecordedClip[]> {
    const recorder = this.recorder;
    if (!recorder) return [];
    this.recorder = null;

    const elapsedMs = Date.now() - this.startedAt;
    recorder.clearOnAudioReady();

    const result = await recorder.stop();
    if (result.status === "error" || !this.fileOutput) return [];

    const paths = result.paths ?? [];
    if (paths.length === 0) return [];

    // FileInfo.duration covers the whole take; split evenly across rotated
    // files. Only ever used for display, never for a measurement that reaches a
    // grader — those are computed server-side from the audio itself.
    const totalMs = result.duration > 0 ? result.duration * 1000 : elapsedMs;
    return paths.map((path) => ({
      uri: path.startsWith("file://") ? path : `file://${path}`,
      durationMs: totalMs / paths.length,
    }));
  }

  /** Tear down without keeping anything — a cancelled step, or an unmounting
   * screen. */
  async discard(): Promise<void> {
    const recorder = this.recorder;
    if (!recorder) return;
    this.recorder = null;
    recorder.clearOnAudioReady();
    await recorder.stop().catch(() => undefined);
  }
}

export const mic = new Mic();

/** Rate conversion by windowed average, not by picking every Nth sample.
 *
 * Point-sampling 48 kHz down to 16 kHz folds everything above 8 kHz back into
 * the speech band as aliasing — sibilants turn into a metallic buzz, which is
 * precisely the frequency range a pronunciation read depends on. Averaging each
 * output window is a crude low-pass, and crude is enough here: the target rate
 * is Gemini's own, and the graded audio never goes through this path (it is
 * written natively to the WAV).
 */
export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate <= toRate) return input; // upsampling would invent detail; leave it
  const ratio = fromRate / toRate;
  const outLength = Math.floor(input.length / ratio);
  const out = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(Math.floor((i + 1) * ratio), input.length);
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

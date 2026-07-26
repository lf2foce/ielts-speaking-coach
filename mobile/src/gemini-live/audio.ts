import { AudioContext } from "react-native-audio-api";
import type { AudioBufferQueueSourceNode, GainNode } from "react-native-audio-api";

/** Speaker out, at the rate Gemini Live emits.
 *
 * The web does this with an AudioWorklet that owns a ring buffer. Here the
 * native `AudioBufferQueueSourceNode` IS that ring buffer — chunks are decoded
 * on the native side (`decodePCMInBase64` never brings 24 kHz audio through
 * JavaScript) and queued behind whatever is already playing.
 *
 * The two details carried over from the web worklet, because both are audible:
 *
 * - **Prime before starting.** Playing the first chunk the instant it lands means
 *   the queue runs dry on the next network hiccup, and a dry queue is a click.
 *   A couple of chunks of head start absorbs the jitter.
 * - **Fade out on interrupt, don't cut.** When the learner talks over the model
 *   it must stop like a person would. Dropping the queue mid-sample is a pop;
 *   15 ms of ramp is a stop.
 */

const PLAYBACK_RATE = 24_000; // what Gemini Live emits
const PRIME_CHUNKS = 2;
const FADE_SECONDS = 0.015;

export class SpeakerPlayback {
  private context: AudioContext | null = null;
  private node: AudioBufferQueueSourceNode | null = null;
  private gain: GainNode | null = null;
  private pending: string[] = [];
  private started = false;
  private closed = false;

  /** Bumped on every interrupt. A decode that was in flight when the learner cut
   * in belongs to a turn that no longer exists — without this it lands in the
   * queue *after* `clearBuffers()` and the model says one orphaned syllable. */
  private generation = 0;

  /** Decodes are async, and audio that arrives out of order is worse than audio
   * that arrives late. Chaining them keeps the queue in wire order. */
  private chain: Promise<void> = Promise.resolve();

  async start(): Promise<void> {
    this.closed = false;
    this.started = false;
    this.pending = [];
    this.context = new AudioContext({ sampleRate: PLAYBACK_RATE });
    this.gain = this.context.createGain();
    this.gain.connect(this.context.destination);
    this.spawnNode();
  }

  private spawnNode(): void {
    if (!this.context || !this.gain) return;
    const node = this.context.createBufferQueueSource();
    node.connect(this.gain);
    node.start();
    this.node = node;
  }

  /** Queue a chunk of Gemini's base64 24 kHz PCM16. */
  play(base64: string): void {
    if (this.closed) return;

    if (!this.started) {
      this.pending.push(base64);
      if (this.pending.length < PRIME_CHUNKS) return;
      this.started = true;
      const primed = this.pending;
      this.pending = [];
      for (const chunk of primed) this.enqueue(chunk);
      return;
    }
    this.enqueue(base64);
  }

  private enqueue(base64: string): void {
    const generation = this.generation;
    this.chain = this.chain
      .then(async () => {
        if (this.closed || generation !== this.generation || !this.context) return;
        const buffer = await this.context.decodePCMInBase64(base64, PLAYBACK_RATE, 1);
        // Checked again: the decode itself is an await, and the learner may have
        // interrupted during it.
        if (this.closed || generation !== this.generation) return;
        this.node?.enqueueBuffer(buffer);
      })
      .catch(() => {
        // A chunk that won't decode costs that chunk. Failing the whole
        // conversation over one bad frame would be far worse.
      });
  }

  /** The learner started talking over the model. Drop what's queued and fade the
   * current sample out, so the model stops mid-word like a person would. */
  interrupt(): void {
    if (this.closed || !this.context || !this.gain) return;
    this.generation++;
    this.pending = [];
    this.started = false;

    const now = this.context.currentTime;
    this.gain.gain.cancelScheduledValues(now);
    this.gain.gain.setValueAtTime(this.gain.gain.value, now);
    this.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);

    // Clear only once the ramp has actually run. Clearing immediately would
    // silence the very sample being faded, which is the click this avoids.
    setTimeout(() => {
      if (this.closed || !this.context || !this.gain) return;
      this.node?.clearBuffers();
      this.gain.gain.setValueAtTime(1, this.context.currentTime);
    }, FADE_SECONDS * 1000 + 10);
  }

  stop(): void {
    this.closed = true;
    this.generation++;
    this.pending = [];
    try {
      this.node?.stop();
      this.node?.disconnect();
      this.gain?.disconnect();
      void this.context?.close();
    } catch {
      // Already torn down — the point was to make sure of it.
    }
    this.node = null;
    this.gain = null;
    this.context = null;
  }
}

/** Whether the phone sends the learner's mic to Gemini WHILE the model is
 * speaking.
 *
 * The web can: `getUserMedia({echoCancellation: true})` strips the model's own
 * voice out of the mic, so the learner can cut in mid-sentence and Gemini hears
 * only them. On a phone playing through the loudspeaker there is no such
 * guarantee — iOS gives you hardware AEC through the voice-processing input
 * path, and whether the audio engine ends up on that path is not something this
 * app can assert. Get it wrong and the model hears itself, decides the user is
 * talking, interrupts itself, and the conversation collapses within seconds.
 *
 * So the mic is gated instead: while the model speaks, nothing is forwarded.
 * The cost is barge-in — the learner has to wait for the model to finish, which
 * for an examiner tuned to let beginners think (1.2 s of silence before it takes
 * a turn) is a small loss. The RECORDING is unaffected either way: the WAV is
 * written natively and never stops, so the evidence is continuous whatever the
 * model was allowed to hear.
 *
 * Set false once AEC is confirmed on the target devices, or for headphone use.
 */
export const HALF_DUPLEX = true;

/** How long after the model stops before the mic is forwarded again. Covers the
 * speaker's own decay and the last queued chunk still draining. */
export const UNMUTE_DELAY_MS = 250;

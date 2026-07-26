import * as Speech from "expo-speech";
import { useCallback } from "react";

/** Reads a question aloud and resolves when it has finished — the phone's copy
 * of `web/src/hooks/use-speak.ts`.
 *
 * Resolving on *finished* is the whole point. The recorder only starts once this
 * promise settles; start it earlier and the spoken question is baked into the
 * candidate's audio, corrupting every metric computed from it — speech rate,
 * filler ratio, the lot.
 *
 * Same caveat as the web: this is a prototype crutch. iOS voices differ by
 * device and by which voices the user has downloaded, so two candidates can hear
 * the same question read differently. Pre-render the question audio to files
 * before this is used for a real placement (ARCHITECTURE §9).
 */

/** A synth that never fires `onDone` — no voice installed for the language, or
 * the utterance was dropped — would hang the step forever waiting to record.
 * Cap the wait at roughly how long the line should take to say. */
function maxSpeechMs(text: string) {
  const words = text.trim().split(/\s+/).length;
  return Math.min(15_000, Math.max(3_000, words * 600 + 2_000));
}

interface ActiveSpeech {
  text: string;
  waiters: Array<() => void>;
  timeout: ReturnType<typeof setTimeout>;
}

// expo-speech wraps a process-wide synthesizer, so the in-flight line is tracked
// at module scope rather than per-component.
let active: ActiveSpeech | null = null;

function settle() {
  if (!active) return;
  const { waiters, timeout } = active;
  active = null;
  clearTimeout(timeout);
  waiters.forEach((resolve) => resolve());
}

export function speakAsync(text: string): Promise<void> {
  return new Promise((resolve) => {
    // React invokes effects twice in development, so both passes ask for the
    // same line. Join the utterance already in flight rather than stopping and
    // re-speaking it — restarting mid-word is audible, and on a slow device the
    // stop/speak pair can drop the second utterance entirely.
    if (active?.text === text) {
      active.waiters.push(resolve);
      return;
    }

    if (active) {
      Speech.stop();
      settle();
    }

    const finish = () => {
      if (active?.text === text) settle();
    };

    active = {
      text,
      waiters: [resolve],
      timeout: setTimeout(finish, maxSpeechMs(text)),
    };

    Speech.speak(text, {
      language: "en-GB",
      // Slightly under natural pace: these are exam questions heard once by a
      // learner, not a podcast.
      rate: 0.95,
      onDone: finish,
      onStopped: finish,
      onError: finish,
    });
  });
}

/** Stop anything being read out. Used when a step unmounts, so a question isn't
 * still being spoken over the next screen. */
export function stopSpeaking(): void {
  Speech.stop();
  settle();
}

export function useSpeak() {
  return useCallback((text: string) => speakAsync(text), []);
}

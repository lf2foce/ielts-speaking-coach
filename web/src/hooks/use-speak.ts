"use client";

import { useCallback } from "react";

/** A browser with no installed voices (or one that drops the utterance) never
 * fires `onend`, which would hang the step waiting to start recording. Cap the
 * wait at roughly how long the line should take to say. */
function maxSpeechMs(text: string) {
  const words = text.trim().split(/\s+/).length;
  return Math.min(15_000, Math.max(3_000, words * 600 + 2_000));
}

interface ActiveSpeech {
  text: string;
  /** Held so Chrome can't garbage-collect the utterance mid-sentence. */
  utterance: SpeechSynthesisUtterance;
  waiters: Array<() => void>;
  timeout: ReturnType<typeof setTimeout>;
}

// speechSynthesis is a browser singleton, so the in-flight line is tracked at
// module scope rather than per-component.
let active: ActiveSpeech | null = null;

function settle() {
  if (!active) return;
  const { waiters, timeout } = active;
  active = null;
  clearTimeout(timeout);
  waiters.forEach((resolve) => resolve());
}

/** Placeholder TTS via the browser's built-in Web Speech API. Swap for
 * pre-recorded professional audio in production — this is here only so the
 * "Read aloud" mechanic in the wireframe is testable end-to-end.
 *
 * Resolves once the line has finished being spoken, so callers can wait before
 * they start recording — otherwise the spoken question is baked into the
 * candidate's audio and corrupts the evidence pack. */
export function useSpeak() {
  return useCallback((text: string): Promise<void> => {
    return new Promise((resolve) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        resolve();
        return;
      }

      // React invokes effects twice in development, so both passes ask for the
      // same line. Join the utterance already in flight rather than cancel()
      // and re-speak() it: Chrome wedges the new utterance if speak() follows
      // cancel() too closely — it never speaks and never fires onend.
      if (active?.text === text) {
        active.waiters.push(resolve);
        return;
      }

      if (active) {
        window.speechSynthesis.cancel();
        settle();
      }

      // Chrome's synth can get stuck in a paused state, after which every
      // speak() silently queues instead of playing — and a page reload doesn't
      // clear it. Nudging it back is harmless when it isn't paused.
      if (window.speechSynthesis.paused) window.speechSynthesis.resume();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 0.95;
      const finish = () => {
        if (active?.utterance === utterance) settle();
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      active = {
        text,
        utterance,
        waiters: [resolve],
        timeout: setTimeout(finish, maxSpeechMs(text)),
      };

      window.speechSynthesis.speak(utterance);
    });
  }, []);
}

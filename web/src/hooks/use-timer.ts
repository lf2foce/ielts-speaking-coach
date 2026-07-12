"use client";

import { useEffect, useRef, useState } from "react";

/** Counts up in seconds while `running`, calling `onElapsed` once `limitSeconds` is reached.
 * Mount a fresh instance (e.g. via `key`) whenever you need the count reset. */
export function useTimer(running: boolean, limitSeconds: number, onElapsed?: () => void) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const onElapsedRef = useRef(onElapsed);

  useEffect(() => {
    onElapsedRef.current = onElapsed;
  }, [onElapsed]);

  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const interval = setInterval(() => {
      const seconds = Math.floor((Date.now() - start) / 1000);
      setElapsedSeconds(seconds);
      if (seconds >= limitSeconds) {
        clearInterval(interval);
        onElapsedRef.current?.();
      }
    }, 250);
    return () => clearInterval(interval);
  }, [running, limitSeconds]);

  return { elapsedSeconds, remainingSeconds: Math.max(0, limitSeconds - elapsedSeconds) };
}

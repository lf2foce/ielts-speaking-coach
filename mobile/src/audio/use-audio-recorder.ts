import { useCallback, useRef, useState } from "react";

import type { RecordedClip } from "../api/total";
import { mic } from "./mic";
import { activateSession, configureRecordingSession, requestMicPermission } from "./session";

export type RecorderStatus = "idle" | "requesting" | "ready" | "recording" | "paused" | "error";

/** The mic, shaped for a screen — the phone's copy of
 * `web/src/hooks/use-audio-recorder.ts`.
 *
 * The one difference in the contract: `stop()` hands back a LIST of clips rather
 * than one. The native recorder may rotate its file mid-take, and the upload API
 * already accepts several clips per part and joins them server-side, so a
 * rotation is a non-event instead of a lost recording.
 *
 * There is no `releaseClips` counterpart: web clips are object URLs that leak
 * until revoked, these are files in the cache directory that iOS reclaims.
 */
export function useAudioRecorder() {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const granted = useRef(false);

  const requestMic = useCallback(async (): Promise<boolean> => {
    setStatus("requesting");
    setError(null);
    try {
      const ok = await requestMicPermission();
      if (!ok) {
        setError(
          "We need your microphone to run the test. Turn it on for TOTAL Speaking in Settings, then come back."
        );
        setStatus("error");
        return false;
      }
      configureRecordingSession();
      await activateSession();
      granted.current = true;
      setStatus("ready");
      return true;
    } catch {
      setError("We couldn't reach your microphone. Close any other app using it and try again.");
      setStatus("error");
      return false;
    }
  }, []);

  const start = useCallback(async (options?: { recordToFile?: boolean; fileNamePrefix?: string }) => {
    if (!granted.current) return;
    try {
      await mic.start({
        recordToFile: options?.recordToFile ?? true,
        fileNamePrefix: options?.fileNamePrefix,
      });
      setStatus("recording");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The recording wouldn't start.");
      setStatus("error");
    }
  }, []);

  const pause = useCallback(() => {
    mic.pause();
    setStatus((s) => (s === "recording" ? "paused" : s));
  }, []);

  const resume = useCallback(() => {
    mic.resume();
    setStatus((s) => (s === "paused" ? "recording" : s));
  }, []);

  const stop = useCallback(async (): Promise<RecordedClip[]> => {
    const clips = await mic.stop();
    setStatus((s) => (s === "error" ? s : "ready"));
    return clips;
  }, []);

  /** Give the mic back. Called when a step is done with it, so the iOS recording
   * indicator doesn't stay lit for a test that has moved on. */
  const release = useCallback(async () => {
    await mic.discard();
    granted.current = false;
    setStatus("idle");
  }, []);

  return { status, error, requestMic, start, pause, resume, stop, release };
}

export type AudioRecorder = ReturnType<typeof useAudioRecorder>;

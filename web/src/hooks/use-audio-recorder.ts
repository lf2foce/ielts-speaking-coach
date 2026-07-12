"use client";

import { useCallback, useRef, useState } from "react";

export type RecorderStatus = "idle" | "requesting" | "ready" | "recording" | "paused" | "error";

export interface RecordedClip {
  blob: Blob;
  url: string;
  durationMs: number;
}

/** Frees the object URLs a set of clips holds. Call this once the clips have
 * been uploaded (or discarded) — otherwise the blobs stay in memory for the
 * lifetime of the tab. */
export function releaseClips(clips: (RecordedClip | RecordedClip[] | null)[]) {
  for (const entry of clips) {
    if (!entry) continue;
    for (const clip of Array.isArray(entry) ? entry : [entry]) {
      URL.revokeObjectURL(clip.url);
    }
  }
}

export function useAudioRecorder() {
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef<number>(0);
  const pausedMsRef = useRef<number>(0);
  const pausedAtRef = useRef<number>(0);

  const requestMic = useCallback(async () => {
    setStatus("requesting");
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      setStatus("ready");
      return true;
    } catch (err) {
      setError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "We need your microphone to run the test. Allow access in your browser, then reload."
          : "We couldn't reach your microphone. Check that one is connected, then reload."
      );
      setStatus("error");
      return false;
    }
  }, []);

  const start = useCallback(() => {
    if (!streamRef.current) return;
    chunksRef.current = [];
    pausedMsRef.current = 0;
    const recorder = new MediaRecorder(streamRef.current);
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };
    recorderRef.current = recorder;
    startedAtRef.current = Date.now();
    recorder.start();
    setStatus("recording");
  }, []);

  /** Used while a question is being replayed, so the replayed audio isn't
   * captured into the candidate's own recording. */
  const pause = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    recorder.pause();
    pausedAtRef.current = Date.now();
    setStatus("paused");
  }, []);

  const resume = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "paused") return;
    recorder.resume();
    pausedMsRef.current += Date.now() - pausedAtRef.current;
    setStatus("recording");
  }, []);

  const stop = useCallback((): Promise<RecordedClip | null> => {
    return new Promise((resolve) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        resolve(null);
        return;
      }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        const durationMs = Date.now() - startedAtRef.current - pausedMsRef.current;
        recorderRef.current = null;
        setStatus("ready");
        resolve({ blob, url: URL.createObjectURL(blob), durationMs });
      };
      recorder.stop();
    });
  }, []);

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStatus("idle");
  }, []);

  return { status, error, requestMic, start, pause, resume, stop, release };
}

export type AudioRecorder = ReturnType<typeof useAudioRecorder>;

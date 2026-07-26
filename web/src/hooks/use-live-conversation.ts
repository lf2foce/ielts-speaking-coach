"use client";

import { useEffect, useRef, useState } from "react";
import { LiveConversation } from "@/lib/gemini-live/session";
import { useAuthHeaders } from "@/lib/auth-headers";

export type LiveStatus = "connecting" | "live" | "ended" | "error";

/** Talk to Gemini, and record the learner's own microphone while doing it.
 *
 * The conversation and the recording are two separate things, deliberately:
 * Gemini *listens* so it can answer, but what gets scored is a WAV of the
 * learner's mic — the same thing every other part of the test uploads. So the
 * mic stream is forked: one copy streams to Gemini, one copy goes into a
 * MediaRecorder. Nothing about the scoring pipeline has to know which parts were
 * conversations and which were recordings.
 */
export function useLiveConversation({
  systemInstruction,
  opening,
  enabled = true,
}: {
  systemInstruction: string;
  opening: string;
  enabled?: boolean;
}) {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [botSpeaking, setBotSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);

  const getAuthHeaders = useAuthHeaders();

  const liveRef = useRef<LiveConversation | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    const live = new LiveConversation();
    liveRef.current = live;

    live
      .start({
        systemInstruction,
        opening,
        authHeaders: getAuthHeaders,
        handlers: {
          onOpen: () => !cancelled && setStatus("live"),
          onBotSpeaking: (s) => !cancelled && setBotSpeaking(s),
          onUserSpeaking: (s) => !cancelled && setUserSpeaking(s),
          onClose: () => !cancelled && setStatus((s) => (s === "error" ? s : "ended")),
          onError: (message) => {
            if (cancelled) return;
            setError(message);
            setStatus("error");
          },
        },
      })
      .then(() => {
        if (cancelled || !live.micStream) return;
        // Same mic, recorded independently of what Gemini hears.
        const recorder = new MediaRecorder(live.micStream);
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunksRef.current.push(e.data);
        };
        recorder.start();
        recorderRef.current = recorder;
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Couldn't start the conversation.");
        setStatus("error");
      });

    return () => {
      cancelled = true;
      recorderRef.current?.stop();
      live.stop();
      liveRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  /** End the call and hand back the recording. Stops the recorder *before*
   * tearing down the mic, or the last few seconds are lost with the stream. */
  const finish = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.state === "inactive") {
        liveRef.current?.stop();
        resolve(chunksRef.current.length ? new Blob(chunksRef.current) : null);
        return;
      }
      recorder.onstop = () => {
        liveRef.current?.stop();
        resolve(chunksRef.current.length ? new Blob(chunksRef.current) : null);
      };
      recorder.stop();
    });

  return { status, error, botSpeaking, userSpeaking, finish };
}

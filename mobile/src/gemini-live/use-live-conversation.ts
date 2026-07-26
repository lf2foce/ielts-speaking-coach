import { useEffect, useRef, useState } from "react";

import type { RecordedClip } from "../api/total";
import { LiveConversation } from "./session";

export type LiveStatus = "connecting" | "live" | "ended" | "error";

/** Talk to Gemini, and record the learner's own microphone while doing it — the
 * phone's copy of `web/src/hooks/use-live-conversation.ts`.
 *
 * The conversation and the recording are two separate things, deliberately:
 * Gemini *listens* so it can answer, but what gets scored is a WAV of the
 * learner's mic — the same thing every other part of the test uploads. Nothing
 * about the scoring pipeline has to know which parts were conversations and
 * which were recordings.
 */
export function useLiveConversation({
  systemInstruction,
  opening,
  fileNamePrefix,
  enabled = true,
}: {
  systemInstruction: string;
  opening: string;
  fileNamePrefix?: string;
  enabled?: boolean;
}) {
  const [status, setStatus] = useState<LiveStatus>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [botSpeaking, setBotSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);

  const liveRef = useRef<LiveConversation | null>(null);
  /** Set once `finish()` has taken the recording, so an unmount afterwards
   * doesn't try to stop a session that has already handed its file over. */
  const finishedRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    const live = new LiveConversation();
    liveRef.current = live;
    finishedRef.current = false;

    void live
      .start({
        systemInstruction,
        opening,
        fileNamePrefix,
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
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Couldn't start the conversation.");
        setStatus("error");
      });

    return () => {
      cancelled = true;
      if (!finishedRef.current) live.stop();
      liveRef.current = null;
    };
    // Started once per mount: the system instruction and opening are fixed for
    // the life of a step, and re-running this would hang up mid-conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  /** End the call and hand back the recording. */
  const finish = async (): Promise<RecordedClip[]> => {
    finishedRef.current = true;
    const clips = (await liveRef.current?.finish()) ?? [];
    return clips;
  };

  return { status, error, botSpeaking, userSpeaking, finish };
}

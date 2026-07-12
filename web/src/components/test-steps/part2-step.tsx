"use client";

import { useEffect, useState } from "react";
import { PartHeader, PrimaryButton, SecondaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";
import { MicGate, isMicBlocked } from "@/components/total/mic-gate";
import { useAudioRecorder, type RecordedClip } from "@/hooks/use-audio-recorder";
import { useSpeak } from "@/hooks/use-speak";
import { useTimer } from "@/hooks/use-timer";

const MIN_QUESTIONS = 2;

/** Guards against a clip too short to hold any audio frames — see the same
 * constant in sequential-qa.tsx. */
const MIN_ANSWER_SECONDS = 1.5;

export function Part2Step({
  prompt,
  onComplete,
}: {
  prompt: string;
  onComplete: (clip: RecordedClip | null, questionsAsked: number) => void;
}) {
  const [questionsAsked, setQuestionsAsked] = useState(0);
  const recorder = useAudioRecorder();
  const speak = useSpeak();

  const recording = recorder.status === "recording";
  const answer = useTimer(recording, MIN_ANSWER_SECONDS);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ok = await recorder.requestMic();
      if (!ok || cancelled) return;
      await speak(prompt);
      if (!cancelled) recorder.start();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isMicBlocked(recorder)) return <MicGate recorder={recorder} />;

  const handleDone = async () => {
    const clip = await recorder.stop();
    recorder.release();
    onComplete(clip, questionsAsked);
  };

  const longEnough = answer.elapsedSeconds >= MIN_ANSWER_SECONDS;

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader eyebrow="Part 2 · Surprise me · 1 of 2 prompts" />

      <div className="rounded-2xl bg-total-gold/10 p-4 text-sm text-total-navy-dark">
        &ldquo;{prompt}&rdquo;
      </div>

      <p className="mt-4 text-sm font-semibold text-total-navy">Your turn to ask.</p>
      <p className="text-sm text-total-gray">
        Ask me {MIN_QUESTIONS}&ndash;3 follow-up questions about this. Tap the counter after each
        one.
      </p>

      <div className="flex flex-1 flex-col items-center justify-center gap-2">
        <MicOrb recording={recording} />
        <VuBars active={recording} />
        <p className="text-xs font-medium text-total-gray">
          {recorder.status === "ready"
            ? "Listen…"
            : `Questions asked: ${questionsAsked} of ${MIN_QUESTIONS}–3`}
        </p>
      </div>

      <div className="flex gap-2">
        <SecondaryButton onClick={() => setQuestionsAsked((n) => n + 1)} disabled={!recording}>
          I asked one +
        </SecondaryButton>
        <PrimaryButton
          onClick={handleDone}
          disabled={!recording || !longEnough || questionsAsked < MIN_QUESTIONS}
        >
          I&apos;ve asked my questions →
        </PrimaryButton>
      </div>
    </div>
  );
}

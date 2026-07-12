"use client";

import { useEffect, useState } from "react";
import { PartHeader, PrimaryButton } from "@/components/total/shell";
import { MicOrb } from "@/components/total/mic-orb";
import { MicGate, isMicBlocked } from "@/components/total/mic-gate";
import { useAudioRecorder, type RecordedClip } from "@/hooks/use-audio-recorder";
import { useSpeak } from "@/hooks/use-speak";
import { useTimer } from "@/hooks/use-timer";

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function PrepPhase({
  eyebrow,
  prompt,
  prepSeconds,
  onReady,
}: {
  eyebrow: string;
  prompt: string;
  prepSeconds: number;
  onReady: () => void;
}) {
  const prep = useTimer(true, prepSeconds, onReady);

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader eyebrow={`${eyebrow} · Prepare · ${formatTime(prep.remainingSeconds)}`} />
      <div className="rounded-2xl border border-dashed border-total-navy/30 p-4 text-sm text-total-navy-dark">
        {prompt}
      </div>
      <p className="mt-3 text-xs text-total-gray">
        Take a moment to plan. Recording starts automatically when the timer ends.
      </p>
      <div className="mt-auto pt-4">
        <PrimaryButton onClick={onReady}>I&apos;m ready — start now</PrimaryButton>
      </div>
    </div>
  );
}

function SpeakPhase({
  eyebrow,
  prompt,
  speakSeconds,
  minSpeakSeconds,
  onComplete,
}: {
  eyebrow: string;
  prompt: string;
  speakSeconds: number;
  minSpeakSeconds: number;
  onComplete: (clip: RecordedClip | null) => void;
}) {
  const recorder = useAudioRecorder();
  const speak = useSpeak();

  const finish = async () => {
    const clip = await recorder.stop();
    recorder.release();
    onComplete(clip);
  };

  const talk = useTimer(recorder.status === "recording", speakSeconds, finish);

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

  const recording = recorder.status === "recording";

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader
        eyebrow={`${eyebrow} · Speak · ${formatTime(talk.elapsedSeconds)}/${formatTime(speakSeconds)}`}
      />
      <p className="text-xs text-total-gray">{prompt}</p>

      <div className="flex flex-1 flex-col items-center justify-center gap-2">
        <MicOrb recording={recording} progress={talk.elapsedSeconds / speakSeconds} />
        <p className="text-xs font-medium text-total-navy">
          {recording ? "Keep going — use the full time." : "Listen to the question…"}
        </p>
      </div>

      <PrimaryButton onClick={finish} disabled={!recording || talk.elapsedSeconds < minSpeakSeconds}>
        Finish speaking
      </PrimaryButton>
    </div>
  );
}

export function TimedSpeakStep({
  eyebrow,
  prompt,
  prepSeconds,
  speakSeconds,
  minSpeakSeconds = 20,
  onComplete,
}: {
  eyebrow: string;
  prompt: string;
  /** Set to 0 to skip the prep phase entirely (e.g. Part 5, where the draw
   * screen already gave the candidate time with the card). */
  prepSeconds: number;
  speakSeconds: number;
  minSpeakSeconds?: number;
  onComplete: (clip: RecordedClip | null) => void;
}) {
  const [phase, setPhase] = useState<"prep" | "speak">(prepSeconds > 0 ? "prep" : "speak");

  if (phase === "prep") {
    return (
      <PrepPhase
        eyebrow={eyebrow}
        prompt={prompt}
        prepSeconds={prepSeconds}
        onReady={() => setPhase("speak")}
      />
    );
  }

  return (
    <SpeakPhase
      eyebrow={eyebrow}
      prompt={prompt}
      speakSeconds={speakSeconds}
      minSpeakSeconds={minSpeakSeconds}
      onComplete={onComplete}
    />
  );
}

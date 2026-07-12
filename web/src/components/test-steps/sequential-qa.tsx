"use client";

import { useEffect, useRef, useState } from "react";
import { PartHeader, PrimaryButton, SecondaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";
import { MicGate, isMicBlocked } from "@/components/total/mic-gate";
import { useAudioRecorder, type AudioRecorder, type RecordedClip } from "@/hooks/use-audio-recorder";
import { useSpeak } from "@/hooks/use-speak";
import { useTimer } from "@/hooks/use-timer";

/** A tap on "Done" the instant recording starts leaves MediaRecorder with a
 * container header and no audio frames — an unusable clip. No real answer is
 * that short, so the button simply waits. */
const MIN_ANSWER_SECONDS = 1.5;

/** One question: read it aloud, then record the answer. Mounted fresh per
 * question (keyed on index by the parent), so there's no stale-index race
 * between "the previous answer stopped recording" and "the next question
 * starts". */
function QuestionTurn({
  eyebrow,
  question,
  index,
  total,
  scored,
  recorder,
  onDone,
}: {
  eyebrow: string;
  question: string;
  index: number;
  total: number;
  scored: boolean;
  recorder: AudioRecorder;
  onDone: (clip: RecordedClip | null) => void;
}) {
  const [replayed, setReplayed] = useState(false);
  const speak = useSpeak();

  const recording = recorder.status === "recording";
  const answer = useTimer(recording, MIN_ANSWER_SECONDS);

  useEffect(() => {
    let cancelled = false;
    // Record only after the question has finished playing — otherwise the
    // spoken question ends up inside the candidate's audio.
    speak(question).then(() => {
      if (!cancelled) recorder.start();
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleReplay = async () => {
    setReplayed(true);
    recorder.pause();
    await speak(question);
    recorder.resume();
  };

  const handleDone = async () => {
    onDone(await recorder.stop());
  };

  const speaking = recorder.status === "ready";
  const paused = recorder.status === "paused";
  const longEnough = answer.elapsedSeconds >= MIN_ANSWER_SECONDS;

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader
        eyebrow={`${eyebrow} · Q${index + 1}/${total}${scored ? "" : " · not scored"}`}
        progress={(index + 1) / total}
      />
      <h2 className="text-lg font-bold leading-snug text-total-navy-dark">{question}</h2>
      <p className="mt-1 text-xs text-total-gray">Read aloud · replay ×1</p>

      <div className="flex flex-1 flex-col items-center justify-center gap-2">
        <MicOrb recording={recording} />
        <VuBars active={recording} />
        <p className="text-xs font-medium text-total-navy">
          {speaking && "Listen to the question…"}
          {recording && "We can hear you clearly"}
          {paused && "Replaying the question…"}
        </p>
      </div>

      <div className="flex gap-2">
        <SecondaryButton onClick={handleReplay} disabled={replayed || !recording}>
          Replay
        </SecondaryButton>
        {/* Also enabled while paused, so a silent replay can't strand the
            candidate on a screen with two dead buttons. */}
        <PrimaryButton onClick={handleDone} disabled={(!recording && !paused) || !longEnough}>
          Done →
        </PrimaryButton>
      </div>
    </div>
  );
}

/** Shared shape for warm-up / Part 1 / Part 4: one question at a time,
 * auto-recording, "Done" advances. */
export function SequentialQA({
  eyebrow,
  questions,
  scored,
  onComplete,
}: {
  eyebrow: string;
  questions: string[];
  scored: boolean;
  onComplete: (clips: RecordedClip[]) => void;
}) {
  const [index, setIndex] = useState(0);
  const clipsRef = useRef<RecordedClip[]>([]);
  const recorder = useAudioRecorder();

  useEffect(() => {
    recorder.requestMic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isMicBlocked(recorder)) return <MicGate recorder={recorder} />;

  const handleDone = (clip: RecordedClip | null) => {
    if (clip) clipsRef.current = [...clipsRef.current, clip];
    if (index + 1 < questions.length) {
      setIndex(index + 1);
    } else {
      recorder.release();
      onComplete(clipsRef.current);
    }
  };

  return (
    <QuestionTurn
      key={index}
      eyebrow={eyebrow}
      question={questions[index]}
      index={index}
      total={questions.length}
      scored={scored}
      recorder={recorder}
      onDone={handleDone}
    />
  );
}

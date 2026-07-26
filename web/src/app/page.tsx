"use client";

import { useRef, useState } from "react";
import { Shell } from "@/components/total/shell";
import { WelcomeStep, type CandidateInfo } from "@/components/test-steps/welcome-step";
import { SequentialQA } from "@/components/test-steps/sequential-qa";
import { Part2Step } from "@/components/test-steps/part2-step";
import { Part3PickStep } from "@/components/test-steps/part3-pick-step";
import { TimedSpeakStep } from "@/components/test-steps/timed-speak-step";
import { Part5DrawStep } from "@/components/test-steps/part5-draw-step";
import { ScoringStep } from "@/components/test-steps/scoring-step";
import { ResultStep } from "@/components/test-steps/result-step";
import {
  pickDiscussionQuestions,
  pickIcebreakerSet,
  pickLuckyDrawCard,
  pickSurpriseMePrompt,
  questionBank,
} from "@/lib/question-bank";
import { createSession, scoreSession, uploadPart, type ScoreResult } from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";
import type { CardTopic, LuckyDrawCard } from "@/types/question-bank";
import { releaseClips, type RecordedClip } from "@/hooks/use-audio-recorder";

type Step =
  | "welcome"
  | "warmup"
  | "part1"
  | "part2"
  | "part3-pick"
  | "part3-speak"
  | "part4"
  | "part5-draw"
  | "part5-speak"
  | "scoring"
  | "result";

/** Drawn fresh each time a candidate begins, so a second sitting never reuses
 * the first sitting's questions. */
interface SessionContent {
  icebreakerSet: string[];
  surpriseMePrompt: string;
  discussionQuestions: [string, string];
  luckyDrawCard: LuckyDrawCard;
}

export default function Home() {
  const [step, setStep] = useState<Step>("welcome");
  const [content, setContent] = useState<SessionContent | null>(null);
  const [pickedTopic, setPickedTopic] = useState<CardTopic | null>(null);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getAuthHeaders = useAuthHeaders();

  const sessionIdRef = useRef<string | null>(null);
  const clipsRef = useRef<RecordedClip[]>([]);
  const uploadsRef = useRef<Promise<unknown>[]>([]);
  const sessionReadyRef = useRef<Promise<string> | null>(null);

  /** Uploads run in the background: the candidate moves straight to the next
   * part rather than watching a spinner, and a slow network doesn't eat into
   * their test. Each upload is tracked so scoring can wait for all of them —
   * scoring a session whose last part is still in flight would grade a test
   * that is missing its final answer. */
  const sendBlobs = (partId: string, prompt: string, blobs: Blob[]) => {
    if (blobs.length === 0) return;

    const upload = (async () => {
      // The session POST may still be in flight when the first part finishes.
      const sessionId = await sessionReadyRef.current;
      if (!sessionId) return;
      await uploadPart(sessionId, partId, prompt, blobs);
    })().catch((err) => setError(err instanceof Error ? err.message : String(err)));

    uploadsRef.current.push(upload);
  };

  const sendPart = (partId: string, prompt: string, clips: (RecordedClip | null)[]) => {
    const kept = clips.filter((c): c is RecordedClip => c !== null);
    clipsRef.current.push(...kept);
    sendBlobs(
      partId,
      prompt,
      kept.map((c) => c.blob)
    );
  };

  const beginTest = async (info: CandidateInfo) => {
    // Drawn here, not during render: these use Math.random(), so running them
    // while rendering would either mismatch hydration or redraw mid-test.
    setContent({
      icebreakerSet: pickIcebreakerSet(),
      surpriseMePrompt: pickSurpriseMePrompt(),
      discussionQuestions: pickDiscussionQuestions(),
      luckyDrawCard: pickLuckyDrawCard(),
    });
    setStep("warmup");

    // Registered in the background so the candidate isn't kept waiting on a
    // network round-trip before they can start speaking. Parts wait on this
    // promise rather than a resolved id, so an early finisher can't upload
    // before the session exists.
    sessionReadyRef.current = getAuthHeaders()
      .then((headers) => createSession(info, headers))
      .then(
        (id) => {
          sessionIdRef.current = id;
          return id;
        },
        (err) => {
          setError(err instanceof Error ? err.message : String(err));
          throw err;
        }
      );
    // Failures surface at scoring time, where there's something useful to say.
    sessionReadyRef.current.catch(() => {});
  };

  const finishTest = async () => {
    setStep("scoring");

    // Every part must have landed before the graders see the session —
    // otherwise the last answer is missing from the evidence pack.
    await Promise.allSettled(uploadsRef.current);

    const scoredSessionId = sessionIdRef.current;
    if (!scoredSessionId) {
      setError("The test wasn't registered with the scoring service, so it can't be scored.");
      setStep("result");
      return;
    }
    try {
      setResult(await scoreSession(scoredSessionId));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setStep("result");
  };

  const resetTest = () => {
    releaseClips(clipsRef.current);
    clipsRef.current = [];
    uploadsRef.current = [];
    sessionIdRef.current = null;
    sessionReadyRef.current = null;
    setResult(null);
    setError(null);
    setContent(null);
    setPickedTopic(null);
    setStep("welcome");
  };

  if (step === "welcome" || !content) {
    return (
      <Shell>
        <WelcomeStep onBegin={beginTest} />
      </Shell>
    );
  }

  return (
    <Shell>
      {step === "warmup" && (
        <SequentialQA
          eyebrow="Warm-up"
          questions={questionBank.warmupQuestions}
          scored={false}
          onComplete={(clips) => {
            // Not scored (spec: the warm-up doubles as the mic check), so it is
            // deliberately not uploaded as evidence.
            clipsRef.current.push(...clips);
            setStep("part1");
          }}
        />
      )}

      {step === "part1" && (
        <SequentialQA
          eyebrow="Part 1 · Icebreakers"
          questions={content.icebreakerSet}
          scored
          onComplete={(clips) => {
            sendPart("part_1", content.icebreakerSet.join(" / "), clips);
            setStep("part2");
          }}
        />
      )}

      {step === "part2" && (
        // A conversation rather than a recording — but it still uploads like
        // one. The browser records the candidate's mic while they talk to the
        // examiner, so the scoring pipeline never learns this part was different.
        <Part2Step
          claim={content.surpriseMePrompt}
          onComplete={(recording) => {
            sendBlobs(
              "part_2",
              `Surprise me — the candidate asks the examiner about: ${content.surpriseMePrompt}`,
              recording ? [recording] : []
            );
            setStep("part3-pick");
          }}
        />
      )}

      {step === "part3-pick" && (
        <Part3PickStep
          cards={questionBank.cardTopics}
          onPicked={(card) => {
            setPickedTopic(card);
            setStep("part3-speak");
          }}
        />
      )}

      {step === "part3-speak" && pickedTopic && (
        <TimedSpeakStep
          eyebrow="Part 3"
          prompt={pickedTopic.prompt}
          prepSeconds={60}
          speakSeconds={60}
          onComplete={(clip) => {
            sendPart("part_3", pickedTopic.prompt, [clip]);
            setStep("part4");
          }}
        />
      )}

      {step === "part4" && (
        <SequentialQA
          eyebrow="Part 4 · Discussion"
          questions={content.discussionQuestions}
          scored
          onComplete={(clips) => {
            sendPart("part_4", content.discussionQuestions.join(" / "), clips);
            setStep("part5-draw");
          }}
        />
      )}

      {step === "part5-draw" && (
        <Part5DrawStep card={content.luckyDrawCard} onDrawn={() => setStep("part5-speak")} />
      )}

      {step === "part5-speak" && (
        <TimedSpeakStep
          eyebrow="Part 5"
          prompt={`${content.luckyDrawCard.label}. Cover: ${content.luckyDrawCard.bullets.join(
            ", "
          )}.`}
          prepSeconds={0}
          speakSeconds={120}
          onComplete={(clip) => {
            sendPart("part_5", content.luckyDrawCard.label, [clip]);
            finishTest();
          }}
        />
      )}

      {step === "scoring" && <ScoringStep />}

      {step === "result" && <ResultStep result={result} error={error} onDone={resetTest} />}
    </Shell>
  );
}

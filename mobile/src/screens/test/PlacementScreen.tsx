import { useFocusEffect } from "@react-navigation/native";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  createSession,
  scoreSession,
  uploadPart,
  type CandidateInfo,
  type RecordedClip,
  type ScoreResult,
} from "../../api/total";
import { mic } from "../../audio/mic";
import { stopSpeaking } from "../../audio/speak";
import {
  pickDiscussionQuestions,
  pickIcebreakerSet,
  pickLuckyDrawCard,
  pickSurpriseMePrompt,
  questionBank,
} from "../../lib/question-bank";
import { TAB_BAR_HIDDEN, TAB_BAR_STYLE } from "../../navigation/tab-bar-style";
import type { MainTabParamList } from "../../navigation/types";
import type { CardTopic, LuckyDrawCard } from "../../types/question-bank";
import { Part2Step } from "./Part2Step";
import { Part3PickStep } from "./Part3PickStep";
import { Part5DrawStep } from "./Part5DrawStep";
import { ResultStep } from "./ResultStep";
import { ScoringStep } from "./ScoringStep";
import { SequentialQA } from "./SequentialQA";
import { TimedSpeakStep } from "./TimedSpeakStep";
import { WelcomeStep } from "./WelcomeStep";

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

export function PlacementScreen({ navigation }: BottomTabScreenProps<MainTabParamList, "Test">) {
  const [step, setStep] = useState<Step>("welcome");
  const [content, setContent] = useState<SessionContent | null>(null);
  const [pickedTopic, setPickedTopic] = useState<CardTopic | null>(null);
  const [result, setResult] = useState<ScoreResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const sessionIdRef = useRef<string | null>(null);
  const uploadsRef = useRef<Promise<unknown>[]>([]);
  const sessionReadyRef = useRef<Promise<string> | null>(null);

  // No web counterpart — a browser has no tab bar. On a phone the five other
  // tabs are one thumb away, and tapping one mid-test unmounts the step machine:
  // the sitting is gone, along with any part not yet uploaded. So the bar is
  // hidden for the duration and comes back at the welcome screen.
  useEffect(() => {
    navigation.setOptions({
      tabBarStyle: step === "welcome" ? TAB_BAR_STYLE : TAB_BAR_HIDDEN,
    });
  }, [navigation, step]);

  // Also no web counterpart: a browser tab that loses focus keeps rendering, a
  // phone screen that loses focus does not. Leaving without stopping means the
  // next question is read aloud over whatever screen the candidate moved to,
  // with the iOS recording indicator still lit behind it.
  useFocusEffect(
    useCallback(
      () => () => {
        stopSpeaking();
        void mic.discard();
      },
      []
    )
  );

  /** Uploads run in the background: the candidate moves straight to the next
   * part rather than watching a spinner, and a slow network doesn't eat into
   * their test. Each upload is tracked so scoring can wait for all of them —
   * scoring a session whose last part is still in flight would grade a test
   * that is missing its final answer. */
  const sendPart = (partId: string, prompt: string, perQuestion: RecordedClip[][]) => {
    // A part is one continuous turn, not N answers: the clips go up together and
    // the server joins them. One question can contribute more than one clip,
    // because the native recorder may rotate its file mid-take.
    const clips = perQuestion.flat();
    if (clips.length === 0) return;

    const upload = (async () => {
      // The session POST may still be in flight when the first part finishes.
      const sessionId = await sessionReadyRef.current;
      if (!sessionId) return;
      await uploadPart(sessionId, partId, prompt, clips);
    })().catch((err) => setError(err instanceof Error ? err.message : String(err)));

    uploadsRef.current.push(upload);
  };

  const beginTest = (info: CandidateInfo) => {
    // Drawn here, not during render: these use Math.random(), so a draw that ran
    // while rendering would deal the candidate a different set of questions on
    // every re-render — mid-test.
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
    sessionReadyRef.current = createSession(info).then(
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
    // Nothing to free: the recordings are WAVs in the cache directory, which the
    // OS reclaims, not object URLs that leak until revoked.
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
    return <WelcomeStep onBegin={beginTest} onNavigate={(door) => navigation.navigate(door)} />;
  }

  // Every step below is KEYED, and it has to be. The web renders the steps as
  // sibling slots — `{step === "warmup" && <SequentialQA …>}` next to
  // `{step === "part1" && <SequentialQA …>}` — so a slot going false unmounts one
  // part and mounts the next. A switch returns them all from the SAME position,
  // where React reconciles by component type: the warm-up's <SequentialQA> and
  // Part 1's <SequentialQA> would be one instance that never remounts. It would
  // keep the question index (Part 1 opening at Q2 of 4), keep the collected
  // clips, and keep a recorder that `release()` had just set back to "idle" —
  // whose `requestMic()` effect only runs on mount. The candidate would be left
  // at "Checking your microphone…" with no way forward. The key is what restores
  // the web's remount-per-step.
  switch (step) {
    case "warmup":
      return (
        <SequentialQA
          key={step}
          eyebrow="Warm-up"
          questions={questionBank.warmupQuestions}
          scored={false}
          onComplete={() => {
            // Not scored (spec: the warm-up doubles as the mic check), so it is
            // deliberately never uploaded as evidence — and on a phone it is
            // never even written to disk, so there is nothing here to keep.
            setStep("part1");
          }}
        />
      );

    case "part1":
      return (
        <SequentialQA
          key={step}
          eyebrow="Part 1 · Icebreakers"
          questions={content.icebreakerSet}
          scored
          onComplete={(clips) => {
            sendPart("part_1", content.icebreakerSet.join(" / "), clips);
            setStep("part2");
          }}
        />
      );

    case "part2":
      return (
        // A conversation rather than a recording — but it still uploads like
        // one. The phone records the candidate's mic while they talk to the
        // examiner, so the scoring pipeline never learns this part was different.
        <Part2Step
          key={step}
          claim={content.surpriseMePrompt}
          onComplete={(recording) => {
            sendPart(
              "part_2",
              `Surprise me — the candidate asks the examiner about: ${content.surpriseMePrompt}`,
              [recording]
            );
            setStep("part3-pick");
          }}
        />
      );

    case "part3-pick":
      return (
        <Part3PickStep
          key={step}
          cards={questionBank.cardTopics}
          onPicked={(card) => {
            setPickedTopic(card);
            setStep("part3-speak");
          }}
        />
      );

    case "part3-speak":
      if (!pickedTopic) return null;
      return (
        <TimedSpeakStep
          key={step}
          eyebrow="Part 3"
          prompt={pickedTopic.prompt}
          prepSeconds={60}
          speakSeconds={60}
          onComplete={(clips) => {
            sendPart("part_3", pickedTopic.prompt, [clips]);
            setStep("part4");
          }}
        />
      );

    case "part4":
      return (
        <SequentialQA
          key={step}
          eyebrow="Part 4 · Discussion"
          questions={content.discussionQuestions}
          scored
          onComplete={(clips) => {
            sendPart("part_4", content.discussionQuestions.join(" / "), clips);
            setStep("part5-draw");
          }}
        />
      );

    case "part5-draw":
      return (
        <Part5DrawStep
          key={step}
          card={content.luckyDrawCard}
          onDrawn={() => setStep("part5-speak")}
        />
      );

    case "part5-speak":
      return (
        <TimedSpeakStep
          key={step}
          eyebrow="Part 5"
          prompt={`${content.luckyDrawCard.label}. Cover: ${content.luckyDrawCard.bullets.join(
            ", "
          )}.`}
          prepSeconds={0}
          speakSeconds={120}
          onComplete={(clips) => {
            sendPart("part_5", content.luckyDrawCard.label, [clips]);
            void finishTest();
          }}
        />
      );

    case "scoring":
      return <ScoringStep key={step} />;

    case "result":
      return <ResultStep key={step} result={result} error={error} onDone={resetTest} />;
  }
}

export default PlacementScreen;

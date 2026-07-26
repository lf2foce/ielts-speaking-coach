import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import {
  createPracticeSession,
  reviewPractice,
  uploadPart,
  type PracticeReview,
  type RecordedClip,
} from "../../api/total";
import {
  Body,
  Centered,
  ErrorText,
  Eyebrow,
  Logo,
  PrimaryButton,
  Screen,
  SecondaryButton,
  Spacer,
  Spinner,
  Title,
} from "../../components/Shell";
import { TAB_BAR_HIDDEN, TAB_BAR_STYLE } from "../../navigation/tab-bar-style";
import type { MainTabParamList } from "../../navigation/types";
import { PracticeChat } from "./PracticeChat";
import { PracticeReviewView } from "./PracticeReviewView";

type Step = "intro" | "chatting" | "reviewing" | "review";

export function PracticeScreen({ navigation }: BottomTabScreenProps<MainTabParamList, "Practice">) {
  const [step, setStep] = useState<Step>("intro");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [recording, setRecording] = useState<RecordedClip[]>([]);
  const [review, setReview] = useState<PracticeReview | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A live conversation holds the microphone and a socket to Gemini, and the
  // upload that follows it is still in flight — a stray tap on another tab would
  // leave both running behind a screen that says nothing about them. The
  // placement test hides the bar for the same reason.
  useEffect(() => {
    const busy = step === "chatting" || step === "reviewing";
    navigation.setOptions({ tabBarStyle: busy ? TAB_BAR_HIDDEN : TAB_BAR_STYLE });
  }, [navigation, step]);

  const start = async () => {
    setError(null);
    try {
      setSessionId(await createPracticeSession());
      setStep("chatting");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("review");
    }
  };

  const finish = (clips: RecordedClip[]) => {
    setRecording(clips);
    setStep("reviewing");
  };

  // Upload, then review. The recording is made on the phone (Gemini only
  // listened; it kept nothing), so it has to land on the server before there is
  // anything to review.
  useEffect(() => {
    if (step !== "reviewing" || !sessionId) return;
    let cancelled = false;

    (async () => {
      if (recording.length === 0) throw new Error("Nothing was recorded in that conversation.");
      await uploadPart(sessionId, "conversation", "Free practice conversation", recording);
      return reviewPractice(sessionId);
    })()
      .then((r) => {
        if (cancelled) return;
        setReview(r);
        setStep("review");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStep("review");
      });

    return () => {
      cancelled = true;
    };
  }, [step, sessionId, recording]);

  const reset = () => {
    setSessionId(null);
    setRecording([]);
    setReview(null);
    setError(null);
    setStep("intro");
  };

  if (step === "intro") {
    return (
      <Screen>
        <Logo />
        <Eyebrow>Practice · not scored</Eyebrow>
        <View style={s.intro}>
          <Title center>Talk to someone in English</Title>
          <Body center>
            Have a real conversation for a few minutes about whatever you like. Nobody is marking
            you and nothing here decides anything.
          </Body>
          <Body center>
            Afterwards you'll get specific feedback — the words that didn't land, the
            grammar to fix, what to practise next.
          </Body>
          {error ? <ErrorText>{error}</ErrorText> : null}
        </View>

        <Spacer />
        <View style={s.actions}>
          <PrimaryButton onPress={() => void start()}>Start talking →</PrimaryButton>
          <SecondaryButton onPress={() => navigation.navigate("Test")}>
            Take the placement test instead
          </SecondaryButton>
        </View>
      </Screen>
    );
  }

  if (step === "chatting") {
    return (
      <Screen>
        {sessionId ? <PracticeChat onFinish={finish} onCancel={reset} /> : null}
      </Screen>
    );
  }

  if (step === "reviewing") {
    return (
      <Screen>
        <Centered>
          <View accessibilityRole="progressbar" accessibilityLabel="Review in progress">
            <Spinner />
          </View>
          <Title center>Listening back…</Title>
          <Body center>Going through what you said, word by word.</Body>
        </Centered>
      </Screen>
    );
  }

  return <PracticeReviewView review={review} error={error} onDone={reset} />;
}

export default PracticeScreen;

const s = StyleSheet.create({
  intro: { marginTop: 12, gap: 12 },
  actions: { gap: 8, paddingTop: 24 },
});

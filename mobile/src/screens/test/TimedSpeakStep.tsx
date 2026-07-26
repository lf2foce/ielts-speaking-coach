import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { RecordedClip } from "../../api/total";
import { useSpeak } from "../../audio/speak";
import { useAudioRecorder } from "../../audio/use-audio-recorder";
import { isMicBlocked, MicGate } from "../../components/MicGate";
import { MicOrb } from "../../components/MicOrb";
import {
  Centered,
  Muted,
  PartHeader,
  PrimaryButton,
  Screen,
  Spacer,
} from "../../components/Shell";
import { useTimer } from "../../hooks/use-timer";
import { clock } from "../../lib/format";
import { colors, radius } from "../../theme/tokens";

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
    <Screen>
      <PartHeader eyebrow={`${eyebrow} · Prepare · ${clock(prep.remainingSeconds)}`} />
      <View style={s.promptCard}>
        <Text style={s.promptText}>{prompt}</Text>
      </View>
      <View style={s.note}>
        <Muted>Take a moment to plan. Recording starts automatically when the timer ends.</Muted>
      </View>
      <Spacer />
      <PrimaryButton onPress={onReady}>I&apos;m ready — start now</PrimaryButton>
    </Screen>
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
  onComplete: (clips: RecordedClip[]) => void;
}) {
  const recorder = useAudioRecorder();
  const speak = useSpeak();

  const finish = async () => {
    const clips = await recorder.stop();
    // One native recorder is shared by every step, so hand it back before the
    // next part asks for it.
    await recorder.release();
    onComplete(clips);
  };

  const talk = useTimer(recorder.status === "recording", speakSeconds, () => void finish());

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ok = await recorder.requestMic();
      if (!ok || cancelled) return;
      // Record only after the prompt has finished playing — otherwise the spoken
      // prompt ends up inside the candidate's audio.
      await speak(prompt);
      if (!cancelled) await recorder.start();
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isMicBlocked(recorder)) {
    return (
      <Screen>
        <MicGate recorder={recorder} />
      </Screen>
    );
  }

  const recording = recorder.status === "recording";

  return (
    <Screen>
      <PartHeader
        eyebrow={`${eyebrow} · Speak · ${clock(talk.elapsedSeconds)}/${clock(speakSeconds)}`}
      />
      <Muted>{prompt}</Muted>

      <Centered>
        <MicOrb recording={recording} progress={talk.elapsedSeconds / speakSeconds} />
        <Text style={s.status}>
          {recording ? "Keep going — use the full time." : "Listen to the question…"}
        </Text>
      </Centered>

      <PrimaryButton
        onPress={() => void finish()}
        disabled={!recording || talk.elapsedSeconds < minSpeakSeconds}
      >
        Finish speaking
      </PrimaryButton>
    </Screen>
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
  onComplete: (clips: RecordedClip[]) => void;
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

const s = StyleSheet.create({
  promptCard: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.navy30,
    borderRadius: radius.lg,
    padding: 16,
  },
  promptText: { fontSize: 14, lineHeight: 21, color: colors.navyDark },
  note: { marginTop: 12 },
  status: { fontSize: 12, fontWeight: "500", color: colors.navy, textAlign: "center" },
});

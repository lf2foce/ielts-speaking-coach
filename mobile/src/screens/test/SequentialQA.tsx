import { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { RecordedClip } from "../../api/total";
import { useSpeak } from "../../audio/speak";
import { useAudioRecorder, type AudioRecorder } from "../../audio/use-audio-recorder";
import { isMicBlocked, MicGate } from "../../components/MicGate";
import { MicOrb, VuBars } from "../../components/MicOrb";
import {
  Centered,
  Muted,
  PartHeader,
  PrimaryButton,
  Screen,
  SecondaryButton,
} from "../../components/Shell";
import { useTimer } from "../../hooks/use-timer";
import { colors } from "../../theme/tokens";

/** A tap on "Done" the instant recording starts leaves a WAV with a header and
 * no audio frames — an unusable clip. No real answer is that short, so the
 * button simply waits. */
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
  onDone: (clips: RecordedClip[]) => void;
}) {
  const [replayed, setReplayed] = useState(false);
  const speak = useSpeak();

  const recording = recorder.status === "recording";
  const answer = useTimer(recording, MIN_ANSWER_SECONDS);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // Record only after the question has finished playing — otherwise the
      // spoken question ends up inside the candidate's audio.
      await speak(question);
      if (cancelled) return;
      // `scored` doubles as "keep the audio". The warm-up is the mic check, not
      // evidence, so there is nothing to write and no reason to spend the disk.
      await recorder.start({ recordToFile: scored });
    })();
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
    <Screen>
      <PartHeader
        eyebrow={`${eyebrow} · Q${index + 1}/${total}${scored ? "" : " · not scored"}`}
        progress={(index + 1) / total}
      />
      <Text style={s.question}>{question}</Text>
      <View style={s.hint}>
        <Muted>Read aloud · replay ×1</Muted>
      </View>

      <Centered>
        <MicOrb recording={recording} />
        <VuBars active={recording} />
        <Text style={s.status}>
          {speaking
            ? "Listen to the question…"
            : recording
              ? "We can hear you clearly"
              : paused
                ? "Replaying the question…"
                : ""}
        </Text>
      </Centered>

      <View style={s.actions}>
        <View style={s.action}>
          <SecondaryButton onPress={() => void handleReplay()} disabled={replayed || !recording}>
            Replay
          </SecondaryButton>
        </View>
        {/* Also enabled while paused, so a silent replay can't strand the
            candidate on a screen with two dead buttons. */}
        <View style={s.action}>
          <PrimaryButton
            onPress={() => void handleDone()}
            disabled={(!recording && !paused) || !longEnough}
          >
            Done →
          </PrimaryButton>
        </View>
      </View>
    </Screen>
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
  /** One entry per answered question. A question can yield more than one clip
   * because the native recorder may rotate its file mid-take; the part is still
   * one continuous turn, and the server joins whatever arrives. */
  onComplete: (clips: RecordedClip[][]) => void;
}) {
  const [index, setIndex] = useState(0);
  const clipsRef = useRef<RecordedClip[][]>([]);
  const recorder = useAudioRecorder();

  useEffect(() => {
    void recorder.requestMic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isMicBlocked(recorder)) {
    return (
      <Screen>
        <MicGate recorder={recorder} />
      </Screen>
    );
  }

  const handleDone = async (clips: RecordedClip[]) => {
    if (clips.length > 0) clipsRef.current = [...clipsRef.current, clips];
    if (index + 1 < questions.length) {
      setIndex(index + 1);
    } else {
      // One native recorder is shared by every step, so hand it back before the
      // next part asks for it.
      await recorder.release();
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
      onDone={(clips) => void handleDone(clips)}
    />
  );
}

const s = StyleSheet.create({
  question: { fontSize: 18, fontWeight: "700", lineHeight: 25, color: colors.navyDark },
  hint: { marginTop: 4 },
  status: { fontSize: 12, fontWeight: "500", color: colors.navy, textAlign: "center" },
  actions: { flexDirection: "row", gap: 8 },
  action: { flex: 1 },
});

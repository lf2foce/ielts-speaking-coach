import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { RecordedClip } from "../../api/total";
import { MicOrb, VuBars } from "../../components/MicOrb";
import { Centered, ErrorText, Muted, PrimaryButton, SecondaryButton } from "../../components/Shell";
import { useLiveConversation } from "../../gemini-live/use-live-conversation";
import { clock } from "../../lib/format";
import { colors } from "../../theme/tokens";

const PARTNER_ROLE = `You are a warm, curious English conversation partner. The person you're talking
to is practising their spoken English. This is a conversation, not a test.

How to talk:
- Be a real conversationalist. React to what they say, share a thought of your
  own, ask what you're actually curious about. Do not interview them.
- Keep your own turns SHORT — a sentence or two. They should be doing most of the
  talking; every second you spend speaking is a second they don't.
- NEVER correct their English, and never comment on it. Not their grammar, not
  their pronunciation, not their word choice. If you understand them, just respond
  to what they meant. A learner being corrected mid-sentence stops taking risks,
  and the risks are where the learning happens. They get detailed feedback after
  the conversation, all at once.
- If they go quiet or seem stuck, offer a small, easy question, or give your own
  answer first so they have something to react to.

Steer gently, without ever announcing it, so the conversation gives them room to
show what they can do — talking about the past, comparing things, imagining
something hypothetical, explaining why they think what they think. If it hasn't
come up naturally, ask about it as a genuine question, not a prompt.

Your replies are spoken aloud: no emojis, no lists, no formatting that can't be
said out loud.`;

/** How long they've been talking. Shown because "talk for a few minutes" is
 * useless advice without a clock, and because a review has little to work with if
 * they stop after thirty seconds.
 *
 * Read off the wall clock rather than counted in ticks: a phone throttles timers
 * the moment the screen dims, and a counted timer would drift behind the audio it
 * is meant to be describing. */
function useElapsed(running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(id);
  }, [running]);
  return seconds;
}

const SUGGESTED_MINIMUM_SECONDS = 60;

export function PracticeChat({
  onFinish,
  onCancel,
}: {
  onFinish: (recording: RecordedClip[]) => void;
  onCancel: (recording: RecordedClip[]) => void;
}) {
  const { status, error, botSpeaking, userSpeaking, finish } = useLiveConversation({
    systemInstruction: PARTNER_ROLE,
    opening:
      "Open the conversation warmly and briefly — say hello, and ask one easy, open question to get them started. Keep it to a sentence or two.",
    fileNamePrefix: "practice",
  });

  const elapsed = useElapsed(status === "live");

  /** Runs once, whichever button gets there first.
   *
   * `finish()` is destructive on a phone in a way the web's was not: the first
   * call takes the WAV off the recorder and every call after it gets an empty
   * list back (`Mic.stop` returns `[]` once `this.recorder` is null). The web's
   * MediaRecorder kept its chunks, so a second tap during the await handed back
   * the same Blob and cost nothing. Here it would hand the screen an empty
   * recording on top of the real one, and a conversation that was recorded fine
   * would come back "Nothing was recorded in that conversation." Stopping the
   * mic takes long enough for a second tap to land. */
  const stopping = useRef(false);
  const stop = async (next: (recording: RecordedClip[]) => void) => {
    if (stopping.current) return;
    stopping.current = true;
    next(await finish());
  };

  // No web counterpart — a browser tab that loses focus keeps rendering, a phone
  // screen that loses focus does not, and this one is holding a microphone.
  //
  // Hiding the tab bar keeps a thumb off the other tabs, but it is not the only
  // way off this screen: Android's back button on a tab navigator jumps to the
  // first tab (`backBehavior` defaults to `firstRoute`), and this component
  // stays MOUNTED when it does — so the mic stays hot, the iOS recording
  // indicator stays lit, and the model carries on talking over whatever screen
  // the learner landed on. The placement test stops its mic on blur for the
  // same reason; the difference here is that by this point there is a real
  // recording and it is theirs, so leaving finishes the conversation rather
  // than discarding it.
  const finishOnBlur = useRef<() => void>(() => {});
  useEffect(() => {
    finishOnBlur.current = () => void stop(onFinish);
  });
  // Cleanup-only, with no deps: it must fire when focus is lost, not whenever a
  // render gives `stop` a new identity — that would end the conversation on the
  // first tick of the clock.
  useFocusEffect(useCallback(() => () => finishOnBlur.current(), []));

  if (status === "error") {
    return (
      <View style={s.fill}>
        <Centered>
          <ErrorText>{error ?? "The connection dropped."}</ErrorText>
          <Muted center>Anything you said before this is still saved.</Muted>
        </Centered>
        <PrimaryButton onPress={() => void stop(onFinish)}>See my feedback</PrimaryButton>
      </View>
    );
  }

  const longEnough = elapsed >= SUGGESTED_MINIMUM_SECONDS;

  return (
    <View style={s.fill}>
      <View style={s.header}>
        <Text style={s.headerLabel}>Practice</Text>
        <Text style={[s.headerLabel, s.clock]}>{clock(elapsed)}</Text>
      </View>

      <Text style={s.title}>Just talk. Nothing here is scored.</Text>
      <Text style={s.blurb}>
        Say whatever you like, however you like. You'll get detailed feedback afterwards — so
        make mistakes freely, that's what it's for.
      </Text>

      <View style={s.stage}>
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <Text style={s.status}>
          {status === "connecting"
            ? "Connecting…"
            : status === "ended"
              ? "Conversation ended."
              : botSpeaking
                ? "They're speaking…"
                : "Your turn — go ahead."}
        </Text>
      </View>

      {status === "live" && !longEnough && (
        <Text style={s.hint}>
          Keep going for about a minute so there's enough to give you feedback on.
        </Text>
      )}

      <View style={s.actions}>
        <View style={s.action}>
          <SecondaryButton onPress={() => void stop(onCancel)}>Quit</SecondaryButton>
        </View>
        <View style={s.action}>
          <PrimaryButton onPress={() => void stop(onFinish)} disabled={status === "connecting"}>
            Finish & get feedback →
          </PrimaryButton>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },

  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headerLabel: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
  },
  clock: { fontVariant: ["tabular-nums"] },

  title: { marginTop: 16, fontSize: 20, fontWeight: "700", lineHeight: 26, color: colors.navyDark },
  blurb: { marginTop: 8, fontSize: 14, lineHeight: 21, color: colors.gray },

  stage: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  status: { fontSize: 12, fontWeight: "500", color: colors.navy },

  hint: { marginBottom: 12, textAlign: "center", fontSize: 12, color: colors.gray },

  actions: { flexDirection: "row", gap: 8 },
  action: { flex: 1 },
});

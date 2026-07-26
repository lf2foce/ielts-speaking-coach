import { StyleSheet, Text, View } from "react-native";

import type { RecordedClip } from "../../api/total";
import { MicOrb, VuBars } from "../../components/MicOrb";
import {
  Body,
  Centered,
  ErrorText,
  Muted,
  PartHeader,
  PrimaryButton,
  Screen,
} from "../../components/Shell";
import { useLiveConversation } from "../../gemini-live/use-live-conversation";
import { colors, radius } from "../../theme/tokens";

const MIN_QUESTIONS = 2;
const MAX_QUESTIONS = 3;

function examinerRole(claim: string) {
  return `You are the examiner in a spoken English placement test, in the part where
the roles are reversed: the CANDIDATE asks YOU the questions.

You have made this claim about yourself: "${claim}"

Your job:
- Answer each of their questions briefly and in character, staying consistent
  with that claim and with anything you have already said. Invent plausible
  detail; keep it light.
- Do NOT interview the candidate. Do not ask them questions back beyond a short,
  natural acknowledgement. This part exists to hear THEM form questions.
- Do NOT comment on, correct, or praise their English. Scoring happens later,
  separately, and a candidate who feels judged mid-test stops taking risks.
- If they stall, encourage them to ask you anything they're curious about — but
  do not supply the question for them. The question is the thing being assessed.
- Once they have asked ${MIN_QUESTIONS} to ${MAX_QUESTIONS} questions and you have
  answered, thank them warmly and tell them this part is done.

Your replies are spoken aloud: no emojis, no lists, no formatting that can't be
said out loud. Keep them to a sentence or two.`;
}

/** Part 2 — "Surprise me". The only part of the test that is a conversation.
 *
 * Everywhere else a question is read out and the answer is recorded. Here the
 * candidate has to *ask the examiner* questions — and something has to answer
 * them. Canned replies can't: you cannot predict what a candidate will ask.
 *
 * The phone talks to Gemini directly and records the candidate's own mic while
 * it does. That recording is uploaded as part_2 exactly like every other part, so
 * the scoring pipeline never learns this part was different.
 */
export function Part2Step({
  claim,
  onComplete,
}: {
  claim: string;
  onComplete: (recording: RecordedClip[]) => void;
}) {
  const { status, error, botSpeaking, userSpeaking, finish } = useLiveConversation({
    systemInstruction: examinerRole(claim),
    opening:
      "Open by stating your claim in your own words, then invite the candidate to ask you about it.",
    fileNamePrefix: "part2",
  });

  const done = async () => onComplete(await finish());

  if (status === "error") {
    return (
      <Screen>
        <PartHeader eyebrow="Part 2 · Surprise me" />
        <Centered>
          <ErrorText>{error ?? "The examiner couldn't join."}</ErrorText>
          <Muted center>The test carries on. A teacher will look at this part.</Muted>
        </Centered>
        {/* Never a dead end: a missing Part 2 shows up as missing audio at
            scoring time, which holds the result for a human — far better than
            stranding the candidate here. */}
        <PrimaryButton onPress={() => void done()}>Continue →</PrimaryButton>
      </Screen>
    );
  }

  return (
    <Screen>
      <PartHeader eyebrow="Part 2 · Surprise me" />

      <View style={s.claim}>
        <Text style={s.claimText}>&ldquo;{claim}&rdquo;</Text>
      </View>

      <View style={s.instructions}>
        <Text style={s.lead}>Your turn to ask.</Text>
        <Body>
          Ask the examiner {MIN_QUESTIONS}&ndash;{MAX_QUESTIONS} follow-up questions about this.
          They&apos;ll answer you.
        </Body>
      </View>

      <Centered>
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <Text style={s.status}>
          {status === "connecting"
            ? "Connecting to the examiner…"
            : status === "ended"
              ? "That's Part 2 done."
              : botSpeaking
                ? "The examiner is speaking…"
                : "Go ahead — ask your question."}
        </Text>
      </Centered>

      <PrimaryButton onPress={() => void done()} disabled={status === "connecting"}>
        {status === "ended" ? "Continue →" : "I've asked my questions →"}
      </PrimaryButton>
    </Screen>
  );
}

const s = StyleSheet.create({
  claim: { borderRadius: radius.lg, backgroundColor: colors.gold10, padding: 16 },
  claimText: { fontSize: 14, lineHeight: 21, color: colors.navyDark },
  instructions: { marginTop: 16, gap: 2 },
  lead: { fontSize: 14, fontWeight: "600", color: colors.navy },
  status: { fontSize: 12, fontWeight: "500", color: colors.navy, textAlign: "center" },
});

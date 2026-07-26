import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import type { PracticeReview } from "../../api/total";
import {
  Body,
  Card,
  PrimaryButton,
  Screen,
  SectionLabel,
  Spacer,
  Title,
} from "../../components/Shell";
import { colors } from "../../theme/tokens";

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <View style={s.section}>
      <SectionLabel>{title}</SectionLabel>
      <View style={s.stack}>{children}</View>
    </View>
  );
}

/** A correction the learner can act on: what they said, what to say instead, and
 * the reason — quoted, never generalised. */
function Fix({ said, better, why }: { said: string; better: string; why: string }) {
  return (
    <Card>
      <Text style={s.said}>{said}</Text>
      <Text style={s.better}>{better}</Text>
      <Text style={s.why}>{why}</Text>
    </Card>
  );
}

export function PracticeReviewView({
  review,
  error,
  onDone,
}: {
  review: PracticeReview | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <Screen scroll>
        <Title>We couldn't review that conversation</Title>
        <View style={s.errorBody}>
          <Body>{error}</Body>
        </View>
        <Spacer />
        <PrimaryButton onPress={onDone}>Back</PrimaryButton>
      </Screen>
    );
  }

  if (!review) return null;

  const { coaching, features } = review;
  const measurements: [string, string][] = [
    [`${Math.round(features.speaking_time_s)}s`, "you spoke"],
    [`${features.word_count}`, "words"],
    [`${Math.round(features.speech_rate_wpm)}`, "words/min"],
  ];

  return (
    <Screen scroll>
      <Title>How that went</Title>
      <Text style={s.summary}>{coaching.summary}</Text>

      {/* Measured, not judged — so it's shown as fact, separately from the advice. */}
      <View style={s.measurements}>
        {measurements.map(([value, label]) => (
          <Card key={label} style={s.measurement}>
            <Text style={s.measurementValue}>{value}</Text>
            <Text style={s.measurementLabel}>{label}</Text>
          </Card>
        ))}
      </View>

      <Section title="What you did well" count={coaching.strengths.length}>
        {coaching.strengths.map((strength) => (
          <Card key={strength} tone="tint" style={s.tight}>
            <Text style={s.item}>{strength}</Text>
          </Card>
        ))}
      </Section>

      <Section title="Grammar" count={coaching.grammar.length}>
        {coaching.grammar.map((g) => (
          <Fix key={g.said} said={g.said} better={g.correction} why={g.pattern} />
        ))}
      </Section>

      <Section title="Word choice" count={coaching.word_choice.length}>
        {coaching.word_choice.map((w) => (
          <Fix key={w.said} said={w.said} better={w.better} why={w.why} />
        ))}
      </Section>

      <Section title="Pronunciation" count={coaching.pronunciation.length}>
        {coaching.pronunciation.map((p) => (
          <Card key={p.word}>
            <Text style={s.word}>
              {p.word} <Text style={s.heardAs}>→ heard as “{p.heard_as}”</Text>
            </Text>
            <Text style={s.why}>{p.tip}</Text>
          </Card>
        ))}
      </Section>

      <Section title="Fluency" count={coaching.fluency_note ? 1 : 0}>
        <Card tone="tint">
          <Text style={s.item}>{coaching.fluency_note}</Text>
        </Card>
      </Section>

      <Section title="Work on next" count={coaching.work_on_next.length}>
        {coaching.work_on_next.map((w, i) => (
          <Card key={w} tone="gold" style={s.next}>
            <Text style={s.nextIndex}>{i + 1}</Text>
            <Text style={s.nextItem}>{w}</Text>
          </Card>
        ))}
      </Section>

      <Spacer />
      <View style={s.done}>
        <PrimaryButton onPress={onDone}>Done</PrimaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  errorBody: { marginTop: 12 },
  summary: { marginTop: 8, fontSize: 14, lineHeight: 21, color: colors.navyDark },

  measurements: { marginTop: 16, flexDirection: "row", gap: 8 },
  measurement: { flex: 1, alignItems: "center", padding: 8 },
  measurementValue: {
    fontSize: 18,
    fontWeight: "700",
    color: colors.navy,
    fontVariant: ["tabular-nums"],
  },
  measurementLabel: {
    fontSize: 10,
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
  },

  section: { marginTop: 16 },
  stack: { gap: 8 },
  tight: { padding: 8 },
  item: { fontSize: 12, lineHeight: 18, color: colors.navyDark },

  said: { fontSize: 12, lineHeight: 18, color: colors.gray, textDecorationLine: "line-through" },
  better: { marginTop: 4, fontSize: 12, lineHeight: 18, fontWeight: "600", color: colors.navyDark },
  word: { fontSize: 12, lineHeight: 18, fontWeight: "600", color: colors.navyDark },
  heardAs: { fontWeight: "400", color: colors.gray },
  why: { marginTop: 4, fontSize: 12, lineHeight: 18, color: colors.gray },

  next: { flexDirection: "row", gap: 8, padding: 8 },
  nextIndex: { fontSize: 12, lineHeight: 18, fontWeight: "700", color: colors.gold },
  // Without flex the label is measured as if it had the whole row to itself and
  // is clipped instead of wrapping.
  nextItem: { flex: 1, fontSize: 12, lineHeight: 18, color: colors.navyDark },

  done: { paddingTop: 20 },
});

import { StyleSheet, Text, View } from "react-native";

import type { ScoreResult } from "../../api/total";
import {
  Body,
  Card,
  Muted,
  PrimaryButton,
  Screen,
  SectionLabel,
  Spacer,
  Title,
} from "../../components/Shell";
import { colors } from "../../theme/tokens";

/** A held result is not a failure — it means the graders disagreed, or the
 * evidence was too thin to release a placement automatically. The candidate is
 * told a teacher will confirm it; the reasons are for the review queue, not for
 * them. */
function HeldNotice() {
  return (
    <Card tone="gold">
      <Text style={s.held}>A teacher is confirming your result before it&apos;s final.</Text>
    </Card>
  );
}

export function ResultStep({
  result,
  error,
  onDone,
}: {
  result: ScoreResult | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <Screen scroll>
        <Title>We couldn&apos;t score this test</Title>
        <View style={s.block}>
          <Body>{error}</Body>
        </View>
        <View style={s.block}>
          <Body>
            Your recordings were saved. A teacher can score the test from them, so nothing you said
            is lost.
          </Body>
        </View>
        <Spacer />
        <View style={s.footer}>
          <PrimaryButton onPress={onDone}>Done</PrimaryButton>
        </View>
      </Screen>
    );
  }

  if (!result) return null;

  const { pathways, ielts, feedback, held } = result;

  const criteria: [string, number][] = [
    ["Fluency & coherence", ielts.fluency_coherence.score],
    ["Lexical resource", ielts.lexical_resource.score],
    ["Grammatical range", ielts.grammatical_range_accuracy.score],
    ["Pronunciation", ielts.pronunciation.score],
  ];

  return (
    <Screen scroll>
      <Title>Your result</Title>

      {held && (
        <View style={s.block}>
          <HeldNotice />
        </View>
      )}

      <Card style={s.total}>
        <Text style={s.totalValue}>{pathways.total} / 25</Text>
        <Muted center>Pathways speaking score</Muted>
      </Card>

      <View style={s.pair}>
        <Card style={s.half}>
          <Text style={s.bigValue}>{pathways.level}</Text>
          <Muted center>Level</Muted>
        </Card>
        <Card style={s.half}>
          <Text style={[s.bigValue, s.numeric]}>{ielts.overall_band}</Text>
          <Muted center>IELTS band*</Muted>
        </Card>
      </View>

      <Card style={s.block}>
        <SectionLabel>Band per criterion</SectionLabel>
        <View style={s.rows}>
          {criteria.map(([label, band]) => (
            <View key={label} style={s.row}>
              <Text style={s.rowLabel}>{label}</Text>
              <Text style={s.rowValue}>{band}</Text>
            </View>
          ))}
        </View>
      </Card>

      <Card tone="tint" style={s.block}>
        <SectionLabel>Work on next</SectionLabel>
        <View style={s.priorities}>
          {feedback.priorities.map((priority) => (
            <Text key={priority.criterion} style={s.priority}>
              <Text style={s.priorityName}>{priority.criterion}</Text> — {priority.advice[0]}
            </Text>
          ))}
        </View>
      </Card>

      <View style={s.block}>
        <Muted>
          A full report goes to you and the center, and a teacher will suggest a class to visit.
          *Band is indicative — Academic team only.
        </Muted>
      </View>

      <Spacer />

      <View style={s.footer}>
        <PrimaryButton onPress={onDone}>Done</PrimaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  block: { marginTop: 12 },
  footer: { paddingTop: 16 },

  held: {
    fontSize: 12,
    fontWeight: "600",
    lineHeight: 18,
    color: colors.navyDark,
    textAlign: "center",
  },

  total: { marginTop: 16, padding: 16, alignItems: "center" },
  totalValue: {
    fontSize: 36,
    fontWeight: "800",
    color: colors.navy,
    fontVariant: ["tabular-nums"],
  },

  pair: { marginTop: 12, flexDirection: "row", gap: 12 },
  half: { flex: 1, alignItems: "center" },
  bigValue: { fontSize: 22, fontWeight: "700", color: colors.navyDark },
  numeric: { fontVariant: ["tabular-nums"] },

  rows: { gap: 4 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  rowLabel: { fontSize: 12, color: colors.gray, flexShrink: 1 },
  rowValue: {
    fontSize: 12,
    fontWeight: "600",
    color: colors.navyDark,
    fontVariant: ["tabular-nums"],
  },

  priorities: { gap: 8 },
  priority: { fontSize: 12, lineHeight: 18, color: colors.navyDark },
  priorityName: { fontWeight: "600" },
});

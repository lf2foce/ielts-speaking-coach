import { StyleSheet, Text, View } from "react-native";

import type { WritingResult } from "../../api/total";
import { Body, Card, PrimaryButton, Screen, SectionLabel, Spacer, Title } from "../../components/Shell";
import { colors } from "../../theme/tokens";

/** A writing band is indicative, not a formal placement — the grader may have been
 * unsure, or the essay too short. Unlike a held speaking test there's no teacher
 * queue for writing yet, so this says what to do (ask a teacher) rather than
 * promising one is already looking. */
function IndicativeNotice({ reasons }: { reasons: string[] }) {
  return (
    <Card tone="gold" style={s.notice}>
      <Text style={s.noticeTitle}>This band is indicative — a teacher can double-check.</Text>
      {reasons.length > 0 && (
        <View style={s.reasons}>
          {reasons.map((r) => (
            <View key={r} style={s.reason}>
              <Text style={s.bullet}>•</Text>
              <Text style={s.reasonText}>{r}</Text>
            </View>
          ))}
        </View>
      )}
    </Card>
  );
}

export function WritingResultView({
  result,
  error,
  onDone,
}: {
  result: WritingResult | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <Screen scroll>
        <Title>We couldn't grade that</Title>
        <View style={s.errorBody}>
          <Body>{error}</Body>
        </View>
        <Spacer />
        <PrimaryButton onPress={onDone}>Back</PrimaryButton>
      </Screen>
    );
  }

  if (!result) return null;

  const { writing, feedback, held, hold_reasons } = result;
  const criteria: [string, number][] = [
    ["Task response", writing.task_response.score],
    ["Coherence & cohesion", writing.coherence_cohesion.score],
    ["Lexical resource", writing.lexical_resource.score],
    ["Grammatical range", writing.grammatical_range_accuracy.score],
  ];

  return (
    <Screen scroll>
      <Title>Your writing result</Title>

      {held && <IndicativeNotice reasons={hold_reasons} />}

      <Card style={s.band}>
        <Text style={s.bandValue}>{writing.overall_band}</Text>
        <Text style={s.bandLabel}>IELTS Writing band*</Text>
      </Card>

      <Card style={s.panel}>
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

      <Card tone="tint" style={s.panel}>
        <SectionLabel>Work on next</SectionLabel>
        <View style={s.priorities}>
          {feedback.priorities.map((p) => (
            <Text key={p.criterion} style={s.priority}>
              <Text style={s.criterion}>{p.criterion}</Text> — {p.advice[0]}
            </Text>
          ))}
        </View>
      </Card>

      <Text style={s.footnote}>
        *Graded against the IELTS Writing public band descriptors — indicative, for guidance. A
        teacher confirms placement.
      </Text>

      <Spacer />
      <View style={s.done}>
        <PrimaryButton onPress={onDone}>Done</PrimaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  errorBody: { marginTop: 12 },

  notice: { marginTop: 12 },
  noticeTitle: { fontSize: 12, lineHeight: 18, fontWeight: "600", color: colors.navyDark },
  reasons: { marginTop: 4, gap: 2 },
  reason: { flexDirection: "row", gap: 6 },
  bullet: { fontSize: 12, lineHeight: 18, color: colors.navyDark },
  // Without flex the reason is measured as if it had the whole row to itself and
  // is clipped instead of wrapping.
  reasonText: { flex: 1, fontSize: 12, lineHeight: 18, color: colors.navyDark },

  band: { marginTop: 16, alignItems: "center", padding: 16 },
  bandValue: {
    fontSize: 36,
    fontWeight: "800",
    color: colors.navy,
    fontVariant: ["tabular-nums"],
  },
  bandLabel: { fontSize: 12, color: colors.gray },

  panel: { marginTop: 12 },
  rows: { gap: 4 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  rowLabel: { fontSize: 12, lineHeight: 18, color: colors.gray },
  rowValue: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: "600",
    color: colors.navyDark,
    fontVariant: ["tabular-nums"],
  },

  priorities: { gap: 8 },
  priority: { fontSize: 12, lineHeight: 18, color: colors.navyDark },
  criterion: { fontWeight: "600" },

  footnote: { marginTop: 12, fontSize: 12, lineHeight: 18, color: colors.gray },
  done: { paddingTop: 16 },
});

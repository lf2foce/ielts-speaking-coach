import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "@clerk/expo";

import { ApiError } from "../../api/client";
import {
  NotAReviewerError,
  fetchParts,
  fetchReviewQueue,
  getResult,
  releaseResult,
  type CriterionScore,
  type HeldItem,
  type PartRef,
  type ScoreResult,
} from "../../api/total";
import { useSignInSheet } from "../../auth/SignInSheet";
import { PartAudio } from "../../components/PartAudio";
import {
  Body,
  Card,
  Centered,
  Logo,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionLabel,
  Spacer,
  Spinner,
  Title,
} from "../../components/Shell";
import type { RootStackParamList } from "../../navigation/types";
import { colors } from "../../theme/tokens";

type Props = NativeStackScreenProps<RootStackParamList, "ReviewDetail">;

/** Why the graders scored each criterion — the quotes they cited and how sure
 * they were. Low confidence (under the 0.6 hold threshold) is flagged, since it's
 * often the reason the result was held. */
function GraderEvidence({ result }: { result: ScoreResult }) {
  const criteria: [string, CriterionScore][] = [
    ["Fluency & coherence", result.ielts.fluency_coherence],
    ["Lexical resource", result.ielts.lexical_resource],
    ["Grammatical range", result.ielts.grammatical_range_accuracy],
    ["Pronunciation", result.ielts.pronunciation],
  ];
  return (
    <Card style={s.block}>
      <SectionLabel>What the graders cited</SectionLabel>
      <View style={s.criteria}>
        {criteria.map(([label, c]) => {
          const lowConf = c.confidence < 0.6;
          return (
            <View key={label}>
              <View style={s.critHead}>
                <Text style={s.critLabel}>{label}</Text>
                <Text style={s.critMeta}>
                  {`band ${c.score} · `}
                  <Text style={lowConf && s.lowConf}>
                    {`${Math.round(c.confidence * 100)}% sure`}
                  </Text>
                </Text>
              </View>
              <View style={s.evidenceList}>
                {c.cited_evidence.map((e, i) => (
                  <Text key={i} style={s.evidence}>
                    <Text style={s.indicator}>{e.indicator}:</Text> {`“${e.evidence}”`}
                  </Text>
                ))}
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

/** The scores a teacher reads to decide whether a held result stands. A teacher-
 * facing cut of the same numbers the student sees, framed around the decision. */
function ScoreSummary({ result }: { result: ScoreResult }) {
  const { pathways, ielts } = result;
  const criteria: [string, number][] = [
    ["Fluency & coherence", ielts.fluency_coherence.score],
    ["Lexical resource", ielts.lexical_resource.score],
    ["Grammatical range", ielts.grammatical_range_accuracy.score],
    ["Pronunciation", ielts.pronunciation.score],
  ];
  return (
    <View style={s.grid}>
      <Card style={s.gridCell}>
        <Text style={s.headline}>{pathways.level}</Text>
        <Text style={s.caption}>{`${pathways.total} / 25 · Pathways`}</Text>
      </Card>
      <Card style={s.gridCell}>
        <Text style={s.headlineNum}>{ielts.overall_band}</Text>
        <Text style={s.caption}>IELTS band</Text>
      </Card>
      <Card style={s.gridFull}>
        {criteria.map(([label, band]) => (
          <View key={label} style={s.dlRow}>
            <Text style={s.dt}>{label}</Text>
            <Text style={s.dd}>{band}</Text>
          </View>
        ))}
      </Card>
    </View>
  );
}

interface Detail {
  item: HeldItem;
  result: ScoreResult;
  parts: PartRef[];
}

/** One held result, and the decision to release it — the phone's copy of the
 * detail half of `web/src/app/review/page.tsx`. */
export function ReviewDetailScreen({ navigation, route }: Props) {
  const { sessionId } = route.params;
  const { isLoaded, isSignedIn } = useAuth();
  const { openSignIn } = useSignInSheet();

  const [detail, setDetail] = useState<Detail | null>(null);
  const [notReviewer, setNotReviewer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [releasing, setReleasing] = useState(false);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let cancelled = false;

    // The queue comes along with the two detail calls because the candidate's
    // name and the hold reasons live only on the queue row. Refetching beats
    // passing the row through navigation params: params are serialized into
    // navigation state, so a stale one would keep showing an already-released
    // result as held.
    Promise.all([getResult(sessionId), fetchParts(sessionId), fetchReviewQueue()])
      .then(([result, parts, queue]) => {
        if (cancelled) return;
        const item = queue.find((i) => i.session_id === sessionId);
        if (!item) {
          setError("That result is no longer held — someone has already released it.");
          return;
        }
        setDetail({ item, result, parts });
      })
      .catch((err) => {
        if (cancelled) return;
        // A 403 from any of the three means the same thing, so they collapse to
        // one gate: the server decides who may review, and the client only
        // reports that decision (IDENTITY §6).
        if (err instanceof NotAReviewerError || (err instanceof ApiError && err.status === 403)) {
          setNotReviewer(true);
        } else {
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, sessionId]);

  const release = async () => {
    setReleasing(true);
    try {
      await releaseResult(sessionId);
      // Back to the queue, which refetches on focus and so loses this row.
      navigation.goBack();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReleasing(false);
    }
  };

  if (isLoaded && !isSignedIn) {
    return (
      <Screen>
        <Logo />
        <Title center>Reviewer sign-in</Title>
        <View style={s.lede}>
          <Body center>
            Confirming held results is for teachers. Sign in to see your centre&apos;s queue.
          </Body>
        </View>
        <Spacer />
        <View style={s.actions}>
          <PrimaryButton onPress={openSignIn}>Sign in</PrimaryButton>
          <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
        </View>
      </Screen>
    );
  }

  if (notReviewer) {
    return (
      <Screen>
        <Logo />
        <Title center>Not a reviewer</Title>
        <View style={s.lede}>
          <Body center>
            This account isn&apos;t set up to review results. Ask your centre to grant reviewer
            access.
          </Body>
        </View>
        <Spacer />
        <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
      </Screen>
    );
  }

  if (error) {
    return (
      <Screen>
        <Title>Something went wrong</Title>
        <View style={s.lede}>
          <Body>{error}</Body>
        </View>
        <Spacer />
        <PrimaryButton onPress={() => navigation.goBack()}>Back to queue</PrimaryButton>
      </Screen>
    );
  }

  if (!detail) {
    return (
      <Screen>
        <Centered>
          <Spinner />
        </Centered>
      </Screen>
    );
  }

  const { item, result, parts } = detail;

  return (
    <Screen scroll>
      <Text style={s.name}>{item.candidate.full_name || "Candidate"}</Text>
      {item.candidate.email ? <Text style={s.email}>{item.candidate.email}</Text> : null}

      <Card tone="gold" style={s.block}>
        <Text style={s.goldLabel}>Held because</Text>
        {item.hold_reasons.map((r) => (
          <View key={r} style={s.bulletRow}>
            <Text style={s.bullet}>•</Text>
            <Text style={s.bulletText}>{r}</Text>
          </View>
        ))}
      </Card>

      <ScoreSummary result={result} />

      {parts.length > 0 && (
        <Card style={s.block}>
          <SectionLabel>Listen back</SectionLabel>
          {parts.map((part) => (
            <PartAudio key={part.part_id} sessionId={item.session_id} part={part} />
          ))}
        </Card>
      )}

      <GraderEvidence result={result} />

      <View style={s.actions}>
        <PrimaryButton onPress={() => void release()} disabled={releasing}>
          {releasing ? "Releasing…" : "Release to student"}
        </PrimaryButton>
        <SecondaryButton onPress={() => navigation.goBack()}>Back to queue</SecondaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  lede: { marginTop: 6 },
  actions: { marginTop: 16, gap: 8 },
  block: { marginTop: 12 },

  name: { fontSize: 18, fontWeight: "700", color: colors.navyDark },
  email: { fontSize: 12, color: colors.gray },

  goldLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.navyDark,
  },
  bulletRow: { flexDirection: "row", marginTop: 3, gap: 6 },
  bullet: { fontSize: 12, lineHeight: 17, color: colors.navyDark },
  bulletText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.navyDark },

  grid: { marginTop: 12, flexDirection: "row", flexWrap: "wrap", gap: 12 },
  gridCell: { flexGrow: 1, flexBasis: 0, alignItems: "center" },
  gridFull: { flexBasis: "100%" },
  headline: { fontSize: 24, fontWeight: "700", color: colors.navyDark },
  headlineNum: { fontSize: 24, fontWeight: "700", color: colors.navyDark, fontVariant: ["tabular-nums"] },
  caption: { fontSize: 12, color: colors.gray, textAlign: "center" },
  dlRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 2 },
  dt: { fontSize: 12, color: colors.gray },
  dd: { fontSize: 12, fontWeight: "600", color: colors.navyDark, fontVariant: ["tabular-nums"] },

  criteria: { gap: 10 },
  critHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 },
  critLabel: { flexShrink: 1, fontSize: 12, fontWeight: "600", color: colors.navyDark },
  critMeta: { fontSize: 11, color: colors.gray, fontVariant: ["tabular-nums"] },
  lowConf: { fontWeight: "700", color: colors.amber },
  evidenceList: { marginTop: 2, gap: 2 },
  evidence: { fontSize: 11, lineHeight: 15, color: colors.gray },
  indicator: { fontWeight: "600", color: colors.navyDark },
});

export default ReviewDetailScreen;

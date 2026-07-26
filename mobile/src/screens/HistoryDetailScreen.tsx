import { useEffect, useState } from "react";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { StyleSheet, View } from "react-native";

import {
  getResult,
  getReview,
  getWriting,
  type PracticeReview,
  type ScoreResult,
  type WritingResult,
} from "../api/total";
import { Body, Centered, PrimaryButton, Screen, Spacer, Spinner, Title } from "../components/Shell";
import type { RootStackParamList } from "../navigation/types";
import { PracticeReviewView } from "./practice/PracticeReviewView";
import { ResultStep } from "./test/ResultStep";
import { WritingResultView } from "./write/WritingResultView";

/** One past result, opened from the history list — the detail half of
 * `web/src/app/history/page.tsx`.
 *
 * The list row only carries a summary, so the full result is fetched here by
 * mode. The three views are the same components the live flows finish on: a
 * result read a week later must say exactly what it said on the day.
 *
 * They are rendered BARE, with no wrapper. Each of the three already opens with
 * its own `<Screen scroll>` — that is how `PlacementScreen`, `PracticeScreen`
 * and `WriteScreen` render them too. Wrapping them again would put a ScrollView
 * inside a ScrollView and pad the page twice. The web needed the `<Shell>` here
 * because there the three views render plain `<div>`s; on the phone the Screen
 * moved into the view itself.
 */

type Props = NativeStackScreenProps<RootStackParamList, "HistoryDetail">;

type Detail =
  | { kind: "loading" }
  | { kind: "placement"; result: ScoreResult }
  | { kind: "practice"; review: PracticeReview }
  | { kind: "writing"; result: WritingResult }
  | { kind: "error"; message: string };

export default function HistoryDetailScreen({ navigation, route }: Props) {
  const { item } = route.params;
  const [detail, setDetail] = useState<Detail>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (item.mode === "placement") {
          const result = await getResult(item.session_id);
          if (live) setDetail({ kind: "placement", result });
        } else if (item.mode === "writing") {
          const result = await getWriting(item.session_id);
          if (live) setDetail({ kind: "writing", result });
        } else {
          const review = await getReview(item.session_id);
          if (live) setDetail({ kind: "practice", review });
        }
      } catch (err) {
        if (live) {
          setDetail({ kind: "error", message: err instanceof Error ? err.message : String(err) });
        }
      }
    })();
    // A swipe-back pops this screen for good, so a late answer has nowhere to
    // land — unlike the web, where the same component stayed mounted.
    return () => {
      live = false;
    };
  }, [item]);

  const done = () => navigation.goBack();

  if (detail.kind === "loading") {
    return (
      <Screen>
        <Centered>
          <Spinner />
        </Centered>
      </Screen>
    );
  }

  if (detail.kind === "error") {
    return (
      <Screen scroll>
        <Title>Couldn&apos;t open that</Title>
        <View style={s.errorBody}>
          <Body>{detail.message}</Body>
        </View>
        <Spacer />
        <PrimaryButton onPress={done}>Back</PrimaryButton>
      </Screen>
    );
  }

  if (detail.kind === "placement") {
    return <ResultStep result={detail.result} error={null} onDone={done} />;
  }
  if (detail.kind === "writing") {
    return <WritingResultView result={detail.result} error={null} onDone={done} />;
  }
  return <PracticeReviewView review={detail.review} error={null} onDone={done} />;
}

const s = StyleSheet.create({
  errorBody: { marginTop: 12 },
});

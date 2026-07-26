import { View } from "react-native";

import { Body, Centered, Muted, Screen, Spinner, Title } from "../../components/Shell";

/** Held while the dual-grader pipeline runs (transcription, computed features,
 * two independent graders, consistency gate). Real work, so no fake progress
 * bar — a bar that fills on a timer while a request is still in flight tells
 * the candidate a lie. */
export function ScoringStep() {
  return (
    <Screen>
      <Centered>
        <View accessibilityRole="progressbar" accessibilityLabel="Marking in progress">
          <Spinner />
        </View>
        <Title center>Marking with the Pathways rubric…</Title>
        <Body center>
          Parts 1&ndash;5 (0&ndash;3 each) + fluency, grammar, vocabulary, pronunciation, task
          fulfilment (0&ndash;2 each)
        </Body>
        <Muted center>Usually under a minute</Muted>
      </Centered>
    </Screen>
  );
}

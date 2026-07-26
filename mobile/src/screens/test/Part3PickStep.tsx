import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Muted, PartHeader, PrimaryButton, Screen, Spacer } from "../../components/Shell";
import { colors, radius } from "../../theme/tokens";
import type { CardTopic } from "../../types/question-bank";

export function Part3PickStep({
  cards,
  onPicked,
}: {
  cards: CardTopic[];
  onPicked: (card: CardTopic) => void;
}) {
  const [selected, setSelected] = useState<CardTopic | null>(null);

  return (
    <Screen>
      <PartHeader eyebrow="Part 3 · Pick a card" />
      <Text style={s.heading}>Pick one topic. 1 min to prepare, 1 min to talk.</Text>

      <View style={s.grid}>
        {cards.map((card) => {
          const on = selected?.label === card.label;
          return (
            <Pressable
              key={card.label}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setSelected(card)}
              style={[s.card, on ? s.cardOn : s.cardOff]}
            >
              <Text style={[s.cardLabel, on && s.cardLabelOn]}>
                {card.label}
                {on ? " ✓" : ""}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {selected && (
        <View style={s.followUp}>
          <Muted>Which do you prefer, and why?</Muted>
        </View>
      )}

      <Spacer />

      <PrimaryButton onPress={() => selected && onPicked(selected)} disabled={!selected}>
        Start 1-min prep →
      </PrimaryButton>
    </Screen>
  );
}

const s = StyleSheet.create({
  heading: { fontSize: 18, fontWeight: "700", lineHeight: 25, color: colors.navyDark },
  grid: { marginTop: 20, flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: {
    flexGrow: 1,
    flexBasis: "45%",
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
  },
  cardOff: { borderColor: colors.navy15 },
  cardOn: { borderColor: colors.navy, backgroundColor: colors.navy10 },
  cardLabel: { fontSize: 12, fontWeight: "600", color: colors.navyDark },
  cardLabelOn: { color: colors.navy },
  followUp: { marginTop: 16 },
});

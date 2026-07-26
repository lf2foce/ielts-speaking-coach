import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Centered, PartHeader, PrimaryButton, Screen } from "../../components/Shell";
import { colors, radius } from "../../theme/tokens";
import type { LuckyDrawCard } from "../../types/question-bank";

const CARD_WIDTH = 96;
const CARD_HEIGHT = 128;
/** How far the two cards behind peek out, so the deck reads as a deck. */
const FAN = 8;

export function Part5DrawStep({
  card,
  onDrawn,
}: {
  card: LuckyDrawCard;
  onDrawn: () => void;
}) {
  const [drawn, setDrawn] = useState(false);

  return (
    <Screen>
      <PartHeader eyebrow="Part 5 · Lucky draw" />
      <Text style={s.heading}>Last one. Draw a card — speak up to 2 minutes.</Text>

      <Centered>
        {!drawn ? (
          <View style={s.deck}>
            <View style={[s.back, s.backFar]} />
            <View style={[s.back, s.backNear]} />
            <Pressable
              accessibilityRole="button"
              onPress={() => setDrawn(true)}
              style={({ pressed }) => [s.front, pressed && s.frontPressed]}
            >
              <Text style={s.frontLabel}>Draw</Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.drawn}>
            <Text style={s.drawnLabel}>{card.label}</Text>
            <View style={s.bullets}>
              {card.bullets.map((bullet) => (
                <Text key={bullet} style={s.bullet}>
                  {"•  "}
                  {bullet}
                </Text>
              ))}
            </View>
          </View>
        )}
      </Centered>

      <PrimaryButton onPress={onDrawn} disabled={!drawn}>
        Start speaking
      </PrimaryButton>
    </Screen>
  );
}

const s = StyleSheet.create({
  heading: { fontSize: 18, fontWeight: "700", lineHeight: 25, color: colors.navyDark },

  deck: { width: CARD_WIDTH + FAN, height: CARD_HEIGHT + FAN },
  back: {
    position: "absolute",
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderWidth: 1,
    borderRadius: radius.md,
    backgroundColor: colors.white,
  },
  backFar: { top: 0, right: 0, borderColor: colors.navy20 },
  backNear: { top: FAN / 2, right: FAN / 2, borderColor: colors.navy30 },
  front: {
    position: "absolute",
    top: FAN,
    left: 0,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    borderWidth: 2,
    borderColor: colors.navy,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  frontPressed: { backgroundColor: colors.navy05 },
  frontLabel: { fontSize: 12, fontWeight: "600", color: colors.navy },

  drawn: {
    width: "100%",
    borderWidth: 1,
    borderColor: colors.gold,
    backgroundColor: colors.gold10,
    borderRadius: radius.md,
    padding: 16,
  },
  drawnLabel: { fontSize: 14, fontWeight: "700", color: colors.navyDark },
  bullets: { marginTop: 8, gap: 2 },
  bullet: { fontSize: 12, lineHeight: 18, color: colors.gray },
});

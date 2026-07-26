import { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, radius } from "../theme/tokens";

/** The shared chrome — the phone's copy of `web/src/components/total/shell.tsx`.
 *
 * The web app draws a 384 px card floating on a tinted page, because a browser
 * window is much wider than the test needs. A phone IS that width, so the card
 * becomes the screen: same padding, same rounding at the top, no shadow to
 * suggest a surface that isn't there. */

export function Screen({
  children,
  scroll = false,
  style,
}: {
  children: ReactNode;
  /** Set for screens whose content can exceed the viewport (results, history).
   * Steps that fill the screen exactly should stay unscrolled, so the mic orb
   * doesn't drift under a thumb. */
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const padding = {
    paddingTop: insets.top + 12,
    // Always some bottom room: an iPhone's home indicator sits over the last
    // 34 px, and the primary button is always the last thing on the screen.
    paddingBottom: Math.max(insets.bottom, 12) + 8,
  };

  if (scroll) {
    return (
      <ScrollView
        style={s.page}
        contentContainerStyle={[s.body, padding, style]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    );
  }

  return <View style={[s.page, s.body, padding, style]}>{children}</View>;
}

export function Logo() {
  return (
    <View style={s.logoRow}>
      <Text style={s.logo}>TOTAL</Text>
    </View>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <Text style={s.eyebrow}>{children}</Text>;
}

export function Title({ children, center }: { children: ReactNode; center?: boolean }) {
  return <Text style={[s.title, center && s.center]}>{children}</Text>;
}

export function Body({ children, center }: { children: ReactNode; center?: boolean }) {
  return <Text style={[s.body16, center && s.center]}>{children}</Text>;
}

export function Muted({ children, center }: { children: ReactNode; center?: boolean }) {
  return <Text style={[s.muted, center && s.center]}>{children}</Text>;
}

export function ErrorText({ children }: { children: ReactNode }) {
  return <Text style={s.error}>{children}</Text>;
}

export function PartHeader({
  eyebrow,
  title,
  progress,
}: {
  eyebrow: string;
  title?: string;
  /** 0–1. Draws the thin progress rule under the eyebrow. */
  progress?: number;
}) {
  return (
    <View style={s.partHeader}>
      <Text style={s.partEyebrow}>{eyebrow}</Text>
      {progress !== undefined && (
        <View style={s.track}>
          <View style={[s.trackFill, { width: `${Math.max(0, Math.min(1, progress)) * 100}%` }]} />
        </View>
      )}
      {title ? <Text style={s.partTitle}>{title}</Text> : null}
    </View>
  );
}

export function PrimaryButton({
  children,
  onPress,
  disabled,
}: {
  children: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        s.primary,
        pressed && !disabled && s.primaryPressed,
        disabled && s.disabled,
      ]}
    >
      <Text style={s.primaryLabel}>{children}</Text>
    </Pressable>
  );
}

export function SecondaryButton({
  children,
  onPress,
  disabled,
}: {
  children: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        s.secondary,
        pressed && !disabled && s.secondaryPressed,
        disabled && s.disabled,
      ]}
    >
      <Text style={s.secondaryLabel}>{children}</Text>
    </Pressable>
  );
}

/** A bordered panel — the `rounded-2xl border border-total-navy/15` the web
 * app uses for every block of numbers. */
export function Card({
  children,
  style,
  tone = "outline",
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: "outline" | "tint" | "gold";
}) {
  return (
    <View
      style={[
        s.card,
        tone === "tint" && s.cardTint,
        tone === "gold" && s.cardGold,
        tone === "outline" && s.cardOutline,
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <Text style={s.sectionLabel}>{children}</Text>;
}

/** Real work is happening — never a fake progress bar. A bar that fills on a
 * timer while a request is still in flight tells the candidate a lie. */
export function Spinner({ size = "large" }: { size?: "small" | "large" }) {
  return <ActivityIndicator size={size} color={colors.navy} />;
}

export function Centered({ children }: { children: ReactNode }) {
  return <View style={s.centered}>{children}</View>;
}

/** Pushes whatever follows to the bottom of a non-scrolling screen — the
 * equivalent of the web's `mt-auto`. */
export function Spacer() {
  return <View style={s.spacer} />;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  body: { flexGrow: 1, paddingHorizontal: 20 },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  spacer: { flex: 1, minHeight: 12 },
  center: { textAlign: "center" },

  logoRow: { alignItems: "center", marginBottom: 20 },
  logo: {
    fontSize: 24,
    fontWeight: "800",
    letterSpacing: 3.6,
    color: colors.navy,
  },

  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    color: colors.gold,
    textAlign: "center",
  },
  title: { fontSize: 22, fontWeight: "700", color: colors.navyDark, lineHeight: 28 },
  body16: { fontSize: 14, color: colors.gray, lineHeight: 21 },
  muted: { fontSize: 12, color: colors.gray, lineHeight: 18 },
  error: { fontSize: 13, fontWeight: "600", color: colors.red, textAlign: "center" },

  partHeader: { marginBottom: 20 },
  partEyebrow: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
  },
  track: {
    marginTop: 8,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.navy10,
    overflow: "hidden",
  },
  trackFill: { height: 4, borderRadius: radius.pill, backgroundColor: colors.navy },
  partTitle: { marginTop: 16, fontSize: 20, fontWeight: "700", color: colors.navyDark },

  button: {
    borderRadius: radius.md,
    paddingHorizontal: 16,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: colors.navy },
  primaryPressed: { backgroundColor: colors.navyDark },
  primaryLabel: { color: colors.white, fontSize: 14, fontWeight: "600" },
  secondary: { borderWidth: 1, borderColor: colors.navy20, backgroundColor: "transparent" },
  secondaryPressed: { backgroundColor: colors.navy05 },
  secondaryLabel: { color: colors.navy, fontSize: 14, fontWeight: "600" },
  disabled: { opacity: 0.4 },

  card: { borderRadius: radius.lg, padding: 12 },
  cardOutline: { borderWidth: 1, borderColor: colors.navy15 },
  cardTint: { backgroundColor: colors.navy05 },
  cardGold: { borderWidth: 1, borderColor: colors.gold, backgroundColor: colors.gold10 },

  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
    marginBottom: 8,
  },
});

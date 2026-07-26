import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { colors, radius } from "../theme/tokens";

const SIZE = 112;
const RING_RADIUS = 44;
const CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** The recording indicator — the phone's copy of
 * `web/src/components/total/mic-orb.tsx`.
 *
 * The progress ring is the only place a candidate can see how much of a timed
 * part is left while they are talking, so it is drawn from the same numbers the
 * timer uses rather than animated independently. */
export function MicOrb({
  recording,
  progress,
}: {
  recording: boolean;
  /** 0–1. Draws a progress ring around the orb when provided. */
  progress?: number;
}) {
  const stroke = recording ? colors.red : colors.navy;
  const clamped = progress === undefined ? undefined : Math.max(0, Math.min(1, progress));
  const dashOffset = clamped === undefined ? CIRCUMFERENCE : CIRCUMFERENCE * (1 - clamped);

  return (
    <View style={s.orbWrap}>
      {clamped !== undefined && (
        <Svg style={StyleSheet.absoluteFill} viewBox="0 0 100 100">
          <Circle cx={50} cy={50} r={RING_RADIUS} fill="none" stroke={colors.navy15} strokeWidth={4} />
          <Circle
            cx={50}
            cy={50}
            r={RING_RADIUS}
            fill="none"
            stroke={stroke}
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            // Start the ring at 12 o'clock rather than 3.
            transform="rotate(-90 50 50)"
          />
        </Svg>
      )}
      <View style={[s.orb, recording ? s.orbRecording : s.orbIdle]}>
        <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
          <Rect x={9} y={2} width={6} height={12} rx={3} stroke={stroke} strokeWidth={2} />
          <Path d="M5 10a7 7 0 0 0 14 0" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
          <Path d="M12 19v3" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        </Svg>
      </View>
    </View>
  );
}

const BAR_HEIGHTS = [6, 12, 18, 12, 6];

/** Five bars that breathe while someone is talking. Purely decorative — it is
 * NOT a level meter, and deliberately isn't: a real meter reading near-zero on a
 * quiet speaker reads as "the app can't hear me" and makes people shout. */
export function VuBars({ active }: { active: boolean }) {
  return (
    <View style={s.vuRow}>
      {BAR_HEIGHTS.map((height, i) => (
        <VuBar key={i} height={height} delay={i * 90} active={active} />
      ))}
    </View>
  );
}

function VuBar({ height, delay, active }: { height: number; delay: number; active: boolean }) {
  const scale = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active) {
      scale.stopAnimation();
      scale.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, {
          toValue: 1.2,
          duration: 450,
          delay,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.6,
          duration: 450,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [active, delay, scale]);

  return (
    <Animated.View
      style={[
        s.vuBar,
        {
          height: active ? height : 4,
          opacity: active ? 1 : 0.25,
          transform: [{ scaleY: scale }],
        },
      ]}
    />
  );
}

const s = StyleSheet.create({
  orbWrap: { width: SIZE, height: SIZE, alignItems: "center", justifyContent: "center" },
  orb: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  orbIdle: { borderColor: colors.navy, backgroundColor: colors.navy05 },
  orbRecording: { borderColor: colors.red, backgroundColor: "rgba(204,51,51,0.06)" },

  vuRow: { marginTop: 12, flexDirection: "row", alignItems: "flex-end", gap: 4, height: 20 },
  vuBar: { width: 4, borderRadius: radius.pill, backgroundColor: colors.navy },
});

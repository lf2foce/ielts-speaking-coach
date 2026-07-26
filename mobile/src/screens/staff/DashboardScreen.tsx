import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "@clerk/expo";

import { NotAReviewerError, fetchDashboard, type DashboardStats } from "../../api/total";
import { useSignInSheet } from "../../auth/SignInSheet";
import {
  Body,
  Card,
  ErrorText,
  Logo,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionLabel,
  Spacer,
  Spinner,
  Title,
} from "../../components/Shell";
import { formatDate } from "../../lib/format";
import type { RootStackParamList } from "../../navigation/types";
import { colors, radius } from "../../theme/tokens";

type Props = NativeStackScreenProps<RootStackParamList, "Dashboard">;

const MODE_LABEL: Record<DashboardStats["recent"][number]["mode"], string> = {
  placement: "Placement",
  practice: "Practice",
  writing: "Writing",
};

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card style={s.stat}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </Card>
  );
}

/** A labelled distribution as plain views — no chart library, same look as the
 * rest of the app. Bars scale against the biggest bucket so shape reads at a
 * glance even when counts are small. */
function Bars({ title, data }: { title: string; data: [string, number][] }) {
  if (data.length === 0) return null;
  const max = Math.max(...data.map(([, n]) => n));
  return (
    <Card style={s.block}>
      <SectionLabel>{title}</SectionLabel>
      <View style={s.bars}>
        {data.map(([label, count]) => (
          <View key={label} style={s.barRow}>
            <Text style={s.barLabel} numberOfLines={1}>
              {label}
            </Text>
            <View style={s.barTrack}>
              <View style={[s.barFill, { width: `${(count / max) * 100}%` }]} />
            </View>
            <Text style={s.barCount}>{count}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

/** The whole-centre picture — the phone's copy of
 * `web/src/app/dashboard/page.tsx`. */
export function DashboardScreen({ navigation }: Props) {
  const { isLoaded, isSignedIn } = useAuth();
  const { openSignIn } = useSignInSheet();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [notStaff, setNotStaff] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchDashboard()
      .then((s) => {
        setStats(s);
        setNotStaff(false);
        setError(null);
      })
      .catch((err) => {
        if (err instanceof NotAReviewerError) setNotStaff(true);
        else setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  // On focus, not just on mount. On the web every arrival here is a fresh page
  // load, so the numbers are always as of the moment the teacher looked. In a
  // stack the cross-links pop back to a screen that never unmounted, so without
  // this the "Pending review" count a teacher just emptied in the review queue
  // would still be sitting there when they came back.
  useFocusEffect(
    useCallback(() => {
      if (!isLoaded || !isSignedIn) return;
      load();
    }, [isLoaded, isSignedIn, load])
  );

  // Both gates below report the server's answer rather than deciding anything:
  // the role that allows this read is a row in our DB, checked per-endpoint
  // (IDENTITY §6).

  if (isLoaded && !isSignedIn) {
    return (
      <Screen>
        <Logo />
        <Title center>Centre dashboard</Title>
        <View style={s.lede}>
          <Body center>
            The whole-centre picture is for teachers and managers. Sign in to see it.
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

  if (notStaff) {
    return (
      <Screen>
        <Logo />
        <Title center>Staff only</Title>
        <View style={s.lede}>
          <Body center>
            This account isn&apos;t set up as a teacher or manager. Ask your centre for access.
          </Body>
        </View>
        <Spacer />
        <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Logo />
      <Title>Centre dashboard</Title>

      {error ? (
        <View style={s.lede}>
          <ErrorText>{error}</ErrorText>
        </View>
      ) : null}

      {!stats && !error ? (
        <View style={s.loading}>
          <Spinner />
        </View>
      ) : null}

      {stats ? (
        <>
          <View style={s.grid}>
            <Stat label="Placement tests" value={stats.totals.placements} />
            <Stat label="Practices" value={stats.totals.practices} />
            <Stat label="Writings" value={stats.totals.writings} />
            <Stat label="Students" value={stats.totals.students} />
            <Stat label="Last 7 days" value={stats.totals.last_7_days} />
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate("ReviewQueue")}
              style={({ pressed }) => [s.stat, s.pending, pressed && s.pendingPressed]}
            >
              <Text style={s.statValue}>{stats.totals.pending_review}</Text>
              <Text style={s.pendingLabel}>Pending review →</Text>
            </Pressable>
          </View>

          <Bars
            title="Speaking levels"
            data={Object.entries(stats.speaking_levels).sort(([a], [b]) => a.localeCompare(b))}
          />
          <Bars
            title="Writing bands"
            data={Object.entries(stats.writing_bands).sort(([a], [b]) => Number(a) - Number(b))}
          />

          {stats.weaknesses.length > 0 && (
            <Card tone="tint" style={s.block}>
              <SectionLabel>Common weaknesses</SectionLabel>
              <View style={s.rows}>
                {stats.weaknesses.map((w) => (
                  <View key={w.criterion} style={s.row}>
                    <Text style={s.rowLabel}>{w.criterion}</Text>
                    <Text style={s.rowCount}>{w.count}</Text>
                  </View>
                ))}
              </View>
            </Card>
          )}

          <Bars
            title="Activity by week"
            data={stats.weekly.map((w): [string, number] => [w.week, w.count])}
          />

          {stats.recent.length > 0 && (
            <Card style={s.block}>
              <SectionLabel>Recent</SectionLabel>
              <View style={s.rows}>
                {stats.recent.map((r) => (
                  <View key={r.session_id} style={s.recentRow}>
                    {/* The "held" flag sits beside the line rather than inside it:
                        a View can't live in a Text, and a flag folded into the
                        truncated line would be the first thing to disappear. */}
                    <Text style={s.recentText} numberOfLines={1}>
                      <Text style={s.recentMode}>{MODE_LABEL[r.mode]}</Text>
                      {r.name ? ` · ${r.name}` : ""} — {r.outcome}
                    </Text>
                    {r.held ? (
                      <View style={s.heldPill}>
                        <Text style={s.heldPillLabel}>held</Text>
                      </View>
                    ) : null}
                    <Text style={s.recentDate}>{formatDate(r.created_at, false)}</Text>
                  </View>
                ))}
              </View>
            </Card>
          )}
        </>
      ) : null}

      <Spacer />

      <View style={s.actions}>
        <View style={s.links}>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("ReviewQueue")}>
            <Text style={s.link}>Review queue</Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("ManageTeam")}>
            <Text style={s.link}>Manage team</Text>
          </Pressable>
        </View>
        <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  lede: { marginTop: 6 },
  actions: { marginTop: 16, gap: 8 },
  links: { flexDirection: "row", justifyContent: "center", gap: 16 },
  link: { fontSize: 12, fontWeight: "600", color: colors.gray },
  block: { marginTop: 12 },
  // A `flex: 1` centre would collapse inside a scroll view, whose content
  // container sizes to what's in it.
  loading: { alignItems: "center", paddingVertical: 32 },

  // Two per row, with the slack between them: percentage widths plus a gap add
  // up to more than the row and would wrap to one column.
  grid: {
    marginTop: 16,
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 8,
  },
  stat: { width: "48.5%", alignItems: "center", paddingVertical: 12, borderRadius: radius.lg },
  statValue: { fontSize: 24, fontWeight: "800", color: colors.navyDark, fontVariant: ["tabular-nums"] },
  statLabel: { fontSize: 11, color: colors.gray, textAlign: "center" },
  pending: { borderWidth: 1, borderColor: colors.gold, backgroundColor: colors.gold10 },
  pendingPressed: { backgroundColor: colors.gold15 },
  pendingLabel: { fontSize: 11, fontWeight: "600", color: colors.navyDark, textAlign: "center" },

  bars: { gap: 6 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  barLabel: { width: 64, fontSize: 12, color: colors.gray },
  barTrack: { flex: 1, height: 12, borderRadius: radius.pill, backgroundColor: colors.navy05 },
  barFill: { height: 12, borderRadius: radius.pill, backgroundColor: colors.navy },
  barCount: {
    width: 22,
    textAlign: "right",
    fontSize: 12,
    fontWeight: "600",
    color: colors.navyDark,
    fontVariant: ["tabular-nums"],
  },

  rows: { gap: 5 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  rowLabel: { flexShrink: 1, fontSize: 12, color: colors.navyDark },
  rowCount: { fontSize: 12, fontWeight: "600", color: colors.navyDark, fontVariant: ["tabular-nums"] },

  recentRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  recentText: { flex: 1, fontSize: 12, color: colors.navyDark },
  recentMode: { fontWeight: "600" },
  recentDate: { fontSize: 12, color: colors.gray },
  heldPill: {
    borderRadius: radius.pill,
    backgroundColor: colors.gold15,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  heldPillLabel: { fontSize: 10, fontWeight: "600", color: colors.navyDark },
});

export default DashboardScreen;

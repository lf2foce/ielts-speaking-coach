import { useCallback, useState } from "react";
import { useAuth } from "@clerk/expo";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import { useFocusEffect, type CompositeScreenProps } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";

import { fetchHistory, type HistoryItem } from "../api/total";
import { Body, Card, Centered, ErrorText, Logo, Screen, Spinner, Title } from "../components/Shell";
import { formatDate } from "../lib/format";
import type { MainTabParamList, RootStackParamList } from "../navigation/types";
import { colors, radius } from "../theme/tokens";

/** Everything a student has done — the phone's copy of
 * `web/src/app/history/page.tsx`.
 *
 * The web page carries list AND detail in one component behind a `View` union,
 * because a browser page has nowhere else to put the detail. Here the detail is
 * a pushed screen, so this file is the list alone. The web's "Back to start"
 * footer link is gone for the same reason: the tab bar is that link.
 */

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, "History">,
  NativeStackScreenProps<RootStackParamList>
>;

const MODE_LABEL: Record<HistoryItem["mode"], string> = {
  placement: "Placement test",
  practice: "Practice",
  writing: "Writing",
};

/** The bands a student has earned, oldest first — placements' IELTS band and
 * writings' overall band on the same 0-9 scale. Practices carry no band. */
function bandTrend(items: HistoryItem[]): { band: number; mode: HistoryItem["mode"] }[] {
  return items
    .map((item) => {
      const band = item.result?.ielts_band ?? item.writing?.overall_band ?? null;
      return band != null ? { band, mode: item.mode } : null;
    })
    .filter((x): x is { band: number; mode: HistoryItem["mode"] } => x !== null)
    .reverse(); // the list arrives newest-first
}

/** A compact "your bands over time" strip. Only shown once there are two banded
 * results — one point isn't a trend. Pure render over the already-fetched list. */
function ProgressStrip({ items }: { items: HistoryItem[] }) {
  const trend = bandTrend(items);
  if (trend.length < 2) return null;

  const first = trend[0].band;
  const latest = trend[trend.length - 1].band;
  const delta = Math.round((latest - first) * 10) / 10;

  return (
    <Card style={s.strip}>
      <View style={s.stripHead}>
        <Text style={s.stripLabel}>Your progress</Text>
        <Text style={s.stripDelta}>{`${delta > 0 ? `+${delta}` : delta} since your first`}</Text>
      </View>
      <View style={s.bars}>
        {trend.map((point, i) => (
          <View key={i} style={s.barColumn}>
            {i === trend.length - 1 && <Text style={s.barValue}>{point.band}</Text>}
            <View
              // The web puts the mode and band in a `title` tooltip; there is no
              // hover on a phone, so the same sentence becomes the bar's
              // screen-reader label instead of vanishing.
              accessible
              accessibilityLabel={`${MODE_LABEL[point.mode]}: band ${point.band}`}
              style={[
                s.bar,
                i === trend.length - 1 ? s.barLatest : s.barOlder,
                { height: Math.max((point.band / 9) * 44, 3) },
              ]}
            />
          </View>
        ))}
      </View>
    </Card>
  );
}

function Badge({ children }: { children: string }) {
  return (
    <View style={s.badge}>
      <Text style={s.badgeText}>{children}</Text>
    </View>
  );
}

function HistoryRow({ item, onOpen }: { item: HistoryItem; onOpen: () => void }) {
  const scored = item.result || item.review || item.writing;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      disabled={!scored}
      style={({ pressed }) => [s.row, pressed && s.rowPressed, !scored && s.rowUnscored]}
    >
      <View style={s.rowHead}>
        <Text style={s.mode}>{MODE_LABEL[item.mode]}</Text>
        <Text style={s.date}>{formatDate(item.created_at)}</Text>
      </View>

      {item.writing && (
        <View style={s.rowLine}>
          <Text style={s.headline}>Band {item.writing.overall_band}</Text>
          <Text style={s.date}>IELTS Writing</Text>
          {item.writing.held && <Badge>indicative</Badge>}
        </View>
      )}

      {item.result && (
        <View style={s.rowLine}>
          <Text style={s.headline}>
            {item.result.pathways_level} · {item.result.pathways_total}/25
          </Text>
          {item.result.ielts_band != null && (
            <Text style={s.secondary}>band {item.result.ielts_band}</Text>
          )}
          {item.result.held && <Badge>teacher confirming</Badge>}
        </View>
      )}

      {item.review && (
        <Text style={s.summary} numberOfLines={2}>
          {item.review.summary}
        </Text>
      )}

      {!scored && (
        <Text style={s.unfinished}>
          {item.status === "collecting" ? "not finished" : "no result"}
        </Text>
      )}
    </Pressable>
  );
}

export default function HistoryScreen({ navigation }: Props) {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const { isLoaded, userId } = useAuth();

  // Wait for Clerk to load before fetching: firing early would resolve to the
  // guest id even for a signed-in user (isSignedIn is false until loaded) and
  // list the wrong history. `userId` is a dependency for the other half of the
  // web's rule — the list must reload when the account CHANGES, not only when
  // it settles, or a sign-in leaves someone else's history on screen.
  const load = useCallback(async () => {
    if (!isLoaded) return;
    try {
      setItems(await fetchHistory());
      setListError(null);
    } catch (err) {
      setListError(err instanceof Error ? err.message : String(err));
    }
  }, [isLoaded, userId]);

  // Refetch on focus, not once on mount: a test finished under another tab has
  // to be here when the student comes back. The callback's identity also
  // changes when auth settles or the account changes, which re-runs this while
  // focused — so signing in reloads the list under the account, as it does on
  // the web.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  return (
    <Screen>
      <FlatList
        data={items ?? []}
        keyExtractor={(item) => item.session_id}
        contentContainerStyle={s.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void refresh()}
            tintColor={colors.navy}
          />
        }
        ListHeaderComponent={
          <View>
            <Logo />
            <Title>Your history</Title>
            <View style={s.subtitle}>
              <Body>Every test and practice you&apos;ve done.</Body>
            </View>
            {items && <ProgressStrip items={items} />}
            {listError && (
              <View style={s.listError}>
                <ErrorText>{listError}</ErrorText>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          listError ? null : items ? (
            <Body>Nothing yet. Take a test or practise, and it&apos;ll show up here.</Body>
          ) : (
            <Centered>
              <Spinner size="small" />
            </Centered>
          )
        }
        renderItem={({ item }) => (
          <HistoryRow item={item} onOpen={() => navigation.navigate("HistoryDetail", { item })} />
        )}
      />
    </Screen>
  );
}

const s = StyleSheet.create({
  list: { flexGrow: 1, gap: 8, paddingBottom: 8 },
  subtitle: { marginTop: 4, marginBottom: 16 },
  listError: { marginTop: 12 },

  strip: { marginBottom: 4 },
  stripHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  stripLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
  },
  stripDelta: { fontSize: 11, fontWeight: "600", color: colors.navyDark },
  bars: { marginTop: 8, height: 56, flexDirection: "row", alignItems: "flex-end", gap: 4 },
  barColumn: { flex: 1, alignItems: "center", gap: 2 },
  barValue: {
    fontSize: 10,
    fontWeight: "700",
    color: colors.navy,
    fontVariant: ["tabular-nums"],
  },
  bar: { width: "100%", borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  barLatest: { backgroundColor: colors.navy },
  barOlder: { backgroundColor: colors.navy25 },

  row: { borderWidth: 1, borderColor: colors.navy15, borderRadius: radius.md, padding: 12 },
  rowPressed: { borderColor: colors.navy30 },
  rowUnscored: { opacity: 0.6 },
  rowHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  rowLine: {
    marginTop: 4,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  mode: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
    textTransform: "uppercase",
    color: colors.gray,
  },
  date: { fontSize: 12, color: colors.gray },
  headline: { fontSize: 14, fontWeight: "700", color: colors.navyDark },
  secondary: { fontSize: 14, color: colors.gray },
  summary: { marginTop: 4, fontSize: 12, lineHeight: 18, color: colors.gray },
  unfinished: { marginTop: 4, fontSize: 12, fontStyle: "italic", color: colors.gray },

  badge: {
    borderRadius: radius.pill,
    backgroundColor: colors.gold15,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: { fontSize: 10, fontWeight: "600", color: colors.navyDark },
});

import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth } from "@clerk/expo";

import { NotAReviewerError, fetchReviewQueue, type HeldItem } from "../../api/total";
import { useSignInSheet } from "../../auth/SignInSheet";
import {
  Body,
  ErrorText,
  Logo,
  PrimaryButton,
  Screen,
  SecondaryButton,
  Spacer,
  Spinner,
  Title,
} from "../../components/Shell";
import { formatDate } from "../../lib/format";
import type { RootStackParamList } from "../../navigation/types";
import { colors, radius } from "../../theme/tokens";

type Props = NativeStackScreenProps<RootStackParamList, "ReviewQueue">;

/** The queue of held results — the phone's copy of the list half of
 * `web/src/app/review/page.tsx`. The web page is list AND detail in one
 * component; on a stack navigator the detail is its own pushed screen. */
export function ReviewQueueScreen({ navigation }: Props) {
  const { isLoaded, isSignedIn } = useAuth();
  const { openSignIn } = useSignInSheet();

  const [items, setItems] = useState<HeldItem[] | null>(null);
  const [notReviewer, setNotReviewer] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchReviewQueue()
      .then((q) => {
        setItems(q);
        setNotReviewer(false);
        setLoadError(null);
      })
      .catch((err) => {
        if (err instanceof NotAReviewerError) setNotReviewer(true);
        else setLoadError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  // On focus, not just on mount: the web dropped a released session from local
  // state because list and detail shared it. Here the detail is a screen that
  // pops back onto a list it can't reach into, so the list re-asks the server —
  // which is also the honest answer when another teacher released it meanwhile.
  useFocusEffect(
    useCallback(() => {
      if (!isLoaded || !isSignedIn) return;
      load();
    }, [isLoaded, isSignedIn, load])
  );

  // --- gates before the queue ---
  //
  // The screen tells a caller without the role, rather than hiding the route:
  // role lives in our DB and is enforced by the API (IDENTITY §6), so the client
  // is never the authorization gate — it only reports what the server decided.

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

  return (
    <Screen scroll>
      <Logo />
      <Title>Review queue</Title>
      <View style={s.lede}>
        <Body>Results held for a teacher to confirm before they reach the student.</Body>
      </View>

      <View style={s.list}>
        {loadError ? <ErrorText>{loadError}</ErrorText> : null}
        {items && items.length === 0 ? <Body>Nothing to review. The queue is clear.</Body> : null}
        {items?.map((item) => (
          <Pressable
            key={item.session_id}
            accessibilityRole="button"
            onPress={() => navigation.navigate("ReviewDetail", { sessionId: item.session_id })}
            style={({ pressed }) => [s.item, pressed && s.itemPressed]}
          >
            <View style={s.itemHead}>
              <Text style={s.itemName} numberOfLines={1}>
                {item.candidate.full_name || "Candidate"}
              </Text>
              <Text style={s.itemDate}>{formatDate(item.created_at)}</Text>
            </View>
            <Text style={s.itemReasons} numberOfLines={2}>
              {item.hold_reasons.join(" · ")}
            </Text>
          </Pressable>
        ))}
        {!items && !loadError ? (
          <View style={s.loading}>
            <Spinner size="small" />
          </View>
        ) : null}
      </View>

      <Spacer />

      <View style={s.actions}>
        {/* Self-gating links: each screen tells a caller without the right role. */}
        <View style={s.links}>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("Dashboard")}>
            <Text style={s.link}>Dashboard</Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("ManageTeam")}>
            <Text style={s.link}>Manage team</Text>
          </Pressable>
        </View>
        {/* The web's "/" is this stack's first screen. */}
        <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  lede: { marginTop: 6 },
  list: { marginTop: 20, gap: 8 },
  // A `flex: 1` centre would collapse here: inside a scroll view the list sizes
  // to its content, and its content is the spinner.
  loading: { alignItems: "center", paddingVertical: 24 },
  actions: { marginTop: 16, gap: 8 },
  links: { flexDirection: "row", justifyContent: "center", gap: 16 },
  link: { fontSize: 12, fontWeight: "600", color: colors.gray },

  item: { borderWidth: 1, borderColor: colors.navy15, borderRadius: radius.md, padding: 12 },
  itemPressed: { borderColor: colors.navy30 },
  itemHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  itemName: { flexShrink: 1, fontSize: 14, fontWeight: "700", color: colors.navyDark },
  itemDate: { fontSize: 12, color: colors.gray },
  itemReasons: { marginTop: 4, fontSize: 12, lineHeight: 17, color: colors.gray },
});

export default ReviewQueueScreen;

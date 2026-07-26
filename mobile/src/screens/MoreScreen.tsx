import { useAuth, useUser } from "@clerk/expo";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type { CompositeScreenProps } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { StyleSheet, Text, View } from "react-native";

import { signedInLabel, useSignInSheet } from "../auth/SignInSheet";
import {
  Card,
  Logo,
  Muted,
  PrimaryButton,
  Screen,
  SecondaryButton,
  SectionLabel,
  Spacer,
  Title,
} from "../components/Shell";
import { API_BASE } from "../config/env";
import type { MainTabParamList, RootStackParamList } from "../navigation/types";
import { colors } from "../theme/tokens";

/** Account, and the doors out of the candidate app.
 *
 * The web has no page like this: it scatters these as links — the sign-in
 * control and the "Teacher? Review held results" line at the foot of the
 * welcome step, and the Dashboard / Review queue / Manage team links in each
 * staff page's footer. A tab bar has no footer to hang them off, so they
 * collect here.
 */

type Props = CompositeScreenProps<
  BottomTabScreenProps<MainTabParamList, "More">,
  NativeStackScreenProps<RootStackParamList>
>;

export default function MoreScreen({ navigation }: Props) {
  const { isLoaded, isSignedIn, signOut } = useAuth();
  const { user } = useUser();
  const { openSignIn } = useSignInSheet();

  return (
    <Screen scroll>
      <Logo />
      <Title>More</Title>

      <View style={s.section}>
        <SectionLabel>Account</SectionLabel>
        {/* Auth is optional: signing in makes results portable across devices,
            but the test itself runs fine as a guest — and a guest's work is
            merged into the account on sign-in, so nothing is lost by waiting.
            Render nothing until Clerk has answered: flashing "Sign in" at
            someone who is already signed in reads as having been logged out. */}
        <Card style={s.account}>
          {!isLoaded ? null : isSignedIn ? (
            <>
              {/* The one place the signed-in wording lives, shared with the
                  welcome step — two screens must not disagree about how an
                  account reads back to its owner. */}
              <Muted>{signedInLabel(user?.primaryEmailAddress?.emailAddress)}</Muted>
              <SecondaryButton onPress={() => void signOut()}>Sign out</SecondaryButton>
            </>
          ) : (
            <PrimaryButton onPress={openSignIn}>Sign in to save your results</PrimaryButton>
          )}
        </Card>
      </View>

      <View style={s.section}>
        <SectionLabel>For staff</SectionLabel>
        {/* Shown to everyone, not hidden behind a role check here. Role lives in
            our DB, so a client-side guess would be both a lie and a second
            source of truth; each of these screens gates ITSELF and tells a
            candidate who taps one that they aren't a teacher. The web keeps the
            same doors visible for the same reason, just quieter. */}
        <View style={s.doors}>
          <SecondaryButton onPress={() => navigation.navigate("Dashboard")}>
            Centre dashboard
          </SecondaryButton>
          <SecondaryButton onPress={() => navigation.navigate("ReviewQueue")}>
            Review queue
          </SecondaryButton>
          <SecondaryButton onPress={() => navigation.navigate("ManageTeam")}>
            Manage team
          </SecondaryButton>
        </View>
      </View>

      <Spacer />

      {/* A browser has an address bar; a phone has nothing. Without this, a
          build pointed at the wrong API is indistinguishable from a broken one. */}
      <Text style={s.apiBase}>{API_BASE}</Text>
    </Screen>
  );
}

const s = StyleSheet.create({
  section: { marginTop: 24 },
  account: { gap: 8, minHeight: 92, justifyContent: "center" },
  doors: { gap: 8 },
  apiBase: { marginTop: 16, fontSize: 11, textAlign: "center", color: colors.grayMuted },
});

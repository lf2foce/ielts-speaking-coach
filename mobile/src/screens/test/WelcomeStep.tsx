import { useAuth, useUser } from "@clerk/expo";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import type { CandidateInfo } from "../../api/total";
import { signedInLabel, useSignInSheet } from "../../auth/SignInSheet";
import {
  Body,
  Eyebrow,
  Logo,
  Muted,
  PrimaryButton,
  Screen,
  SecondaryButton,
  Spacer,
  Title,
} from "../../components/Shell";
import { colors, radius } from "../../theme/tokens";

/** The other doors out of the placement flow. The web renders four links; a
 * phone has no links — each of these is another tab, so the parent hands down a
 * navigate instead of a href. */
export type WelcomeDoor = "Practice" | "Writing" | "History" | "More";

function Toggle<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={s.toggleRow}>
      {options.map((option) => {
        const on = option === value;
        return (
          <Pressable
            key={option}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(option)}
            style={[s.toggle, on ? s.toggleOn : s.toggleOff]}
          >
            {/* "SIMPLE IELTS" is wide enough to wrap inside a flexed row, and a
                wrapped pill sets the whole row two lines tall. */}
            <Text numberOfLines={1} style={[s.toggleLabel, on && s.toggleLabelOn]}>
              {option}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function WelcomeStep({
  onBegin,
  onNavigate,
}: {
  onBegin: (info: CandidateInfo) => void;
  onNavigate: (door: WelcomeDoor) => void;
}) {
  const { isLoaded, isSignedIn, user } = useUser();
  const { signOut } = useAuth();
  const { openSignIn } = useSignInSheet();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [program, setProgram] = useState<CandidateInfo["program"]>("Senior English");
  const [location, setLocation] = useState<CandidateInfo["location"]>("At center");

  // Prefill from the signed-in account, once — but never clobber what they're
  // typing. Clerk's user loads after mount, so this can't be an initial value;
  // adjusting state during render (guarded so it runs once per user) is React's
  // recommended alternative to a setState-in-effect for exactly this case.
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (isSignedIn && user && prefilledFor !== user.id) {
    setPrefilledFor(user.id);
    if (!fullName && user.fullName) setFullName(user.fullName);
    if (!email && user.primaryEmailAddress) setEmail(user.primaryEmailAddress.emailAddress);
  }

  const canBegin = fullName.trim().length > 0 && email.trim().length > 0;
  const begin = () => {
    if (canBegin) onBegin({ fullName, email, program, location });
  };

  return (
    // "Begin" is the last thing under two text fields, so without this the
    // keyboard sits on top of the only button that starts the test.
    <KeyboardAvoidingView
      style={s.fill}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Screen scroll>
        <Logo />
        <Eyebrow>Speaking placement · 5 parts · ~12 min</Eyebrow>
        <View style={s.headline}>
          <Title center>Start with a conversation</Title>
        </View>
        <View style={s.subtitle}>
          <Body center>
            Five short parts. Some you answer, one you ask, two are cards you pick.
          </Body>
        </View>

        {/* Auth is optional: signing in makes results portable across devices,
            but the test itself runs fine as a guest. */}
        <View style={s.authRow}>
          {!isLoaded ? null : isSignedIn ? (
            <>
              <Muted>{signedInLabel(user?.primaryEmailAddress?.emailAddress)}</Muted>
              <Pressable accessibilityRole="button" onPress={() => void signOut()}>
                <Text style={s.authAction}>Sign out</Text>
              </Pressable>
            </>
          ) : (
            <Pressable accessibilityRole="button" onPress={openSignIn}>
              <Text style={s.authAction}>Sign in to save your results</Text>
            </Pressable>
          )}
        </View>

        <View style={s.form}>
          <TextInput
            style={s.input}
            placeholder="Full name"
            placeholderTextColor={colors.grayMuted}
            value={fullName}
            onChangeText={setFullName}
            autoCapitalize="words"
            autoComplete="name"
            textContentType="name"
            returnKeyType="next"
          />
          <TextInput
            style={s.input}
            placeholder="Email (results go here)"
            placeholderTextColor={colors.grayMuted}
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="go"
            onSubmitEditing={begin}
          />
          <Toggle
            options={["Senior English", "SIMPLE IELTS"] as const}
            value={program}
            onChange={setProgram}
          />
          <Toggle
            options={["At center", "At home"] as const}
            value={location}
            onChange={setLocation}
          />
        </View>

        <Spacer />

        <View style={s.doors}>
          <PrimaryButton onPress={begin} disabled={!canBegin}>
            Begin →
          </PrimaryButton>
          {/* The other door. Practice needs no name, no email and no form — it
              places nobody — so it bypasses all of this rather than sitting
              behind it. */}
          <SecondaryButton onPress={() => onNavigate("Practice")}>
            Just practise talking — not scored
          </SecondaryButton>
          <SecondaryButton onPress={() => onNavigate("Writing")}>
            Grade a piece of writing
          </SecondaryButton>
          <Pressable accessibilityRole="button" onPress={() => onNavigate("History")}>
            <Text style={s.textLink}>View my past results</Text>
          </Pressable>
          {/* The teacher door — low-key, since most people here are candidates.
              It leads to More, where the staff screens live; each of those gates
              itself, so a student who follows it is told they aren't a reviewer
              rather than being hidden from it. */}
          <Pressable accessibilityRole="button" onPress={() => onNavigate("More")}>
            <Text style={s.faintLink}>Teacher? Review held results</Text>
          </Pressable>
        </View>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },
  headline: { marginTop: 12 },
  subtitle: { marginTop: 8 },

  authRow: {
    marginTop: 12,
    minHeight: 24,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  authAction: { fontSize: 12, fontWeight: "600", color: colors.navy },

  form: { marginTop: 24, gap: 12 },
  input: {
    borderWidth: 1,
    borderColor: colors.navy20,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 15,
    color: colors.navyDark,
    backgroundColor: colors.white,
  },

  toggleRow: { flexDirection: "row", gap: 8 },
  toggle: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: "center",
  },
  toggleOff: { borderColor: colors.navy25 },
  toggleOn: { borderColor: colors.navy, backgroundColor: colors.navy },
  toggleLabel: { fontSize: 12, fontWeight: "600", color: colors.navy },
  toggleLabelOn: { color: colors.white },

  doors: { paddingTop: 16, gap: 8 },
  textLink: {
    paddingTop: 4,
    textAlign: "center",
    fontSize: 12,
    fontWeight: "600",
    color: colors.gray,
  },
  faintLink: { textAlign: "center", fontSize: 11, color: colors.grayMuted },
});

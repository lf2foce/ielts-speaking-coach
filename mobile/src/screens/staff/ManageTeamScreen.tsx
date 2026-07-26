import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useAuth, useUser } from "@clerk/expo";

import {
  NotAManagerError,
  fetchMembers,
  setMemberRole,
  type Member,
  type MemberRole,
} from "../../api/total";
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
import type { RootStackParamList } from "../../navigation/types";
import { colors, radius } from "../../theme/tokens";

type Props = NativeStackScreenProps<RootStackParamList, "ManageTeam">;

const ROLES: MemberRole[] = ["student", "teacher", "manager"];

/** The three roles as a segmented control. Disabled for the manager's own row
 * (you can't change your own role) and while a change is in flight. */
function RolePicker({
  value,
  disabled,
  onPick,
}: {
  value: MemberRole;
  disabled: boolean;
  onPick: (role: MemberRole) => void;
}) {
  return (
    <View style={s.roleRow}>
      {ROLES.map((role) => {
        const selected = role === value;
        return (
          <Pressable
            key={role}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled: disabled || selected }}
            disabled={disabled || selected}
            onPress={() => onPick(role)}
            style={({ pressed }) => [
              s.pill,
              selected ? s.pillSelected : s.pillIdle,
              !selected && disabled && s.pillDisabled,
              !selected && pressed && s.pillPressed,
            ]}
          >
            <Text style={selected ? s.pillLabelSelected : s.pillLabel}>{role}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Who may review — the phone's copy of `web/src/app/manage/page.tsx`. */
export function ManageTeamScreen({ navigation }: Props) {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const { openSignIn } = useSignInSheet();

  const [members, setMembers] = useState<Member[] | null>(null);
  const [notManager, setNotManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    fetchMembers()
      .then((m) => {
        setMembers(m);
        setNotManager(false);
        setError(null);
      })
      .catch((err) => {
        if (err instanceof NotAManagerError) setNotManager(true);
        else setError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  // On focus, not just on mount: the web reloads this page on every arrival,
  // because the Dashboard / Review queue links here are page loads. In a stack
  // they pop back to a screen that never unmounted, so a role another manager
  // changed meanwhile would otherwise never appear.
  useFocusEffect(
    useCallback(() => {
      if (!isLoaded || !isSignedIn) return;
      load();
    }, [isLoaded, isSignedIn, load])
  );

  const changeRole = async (member: Member, role: MemberRole) => {
    setBusy(member.principal_id);
    setError(null);
    try {
      await setMemberRole(member.principal_id, role);
      setMembers(
        (prev) =>
          prev?.map((m) => (m.principal_id === member.principal_id ? { ...m, role } : m)) ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  // The screen gates itself on what the server answered, never on a role it
  // decided locally: roles live in our DB and are enforced per-endpoint
  // (IDENTITY §6), so a client-side gate would be decoration.

  if (isLoaded && !isSignedIn) {
    return (
      <Screen>
        <Logo />
        <Title center>Manage team</Title>
        <View style={s.lede}>
          <Body center>Sign in with a manager account to set who can review results.</Body>
        </View>
        <Spacer />
        <View style={s.actions}>
          <PrimaryButton onPress={openSignIn}>Sign in</PrimaryButton>
          <SecondaryButton onPress={() => navigation.popToTop()}>Back to start</SecondaryButton>
        </View>
      </Screen>
    );
  }

  if (notManager) {
    return (
      <Screen>
        <Logo />
        <Title center>Managers only</Title>
        <View style={s.lede}>
          <Body center>
            This account can&apos;t manage the team. Ask a manager at your centre for access.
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
      <Title>Manage team</Title>
      <View style={s.lede}>
        <Body>Set each person&apos;s role. Teachers and managers can review held results.</Body>
      </View>

      {error ? (
        <View style={s.lede}>
          <ErrorText>{error}</ErrorText>
        </View>
      ) : null}

      <View style={s.list}>
        {members && members.length === 0 ? (
          <Body>No members yet. People appear here once they sign in.</Body>
        ) : null}
        {members?.map((member) => {
          const isYou = member.clerk_user_id === user?.id;
          return (
            <View key={member.principal_id} style={s.member}>
              <View style={s.memberHead}>
                <Text style={s.email} numberOfLines={1}>
                  {member.email ?? "Unknown"}
                  {isYou ? <Text style={s.you}> (you)</Text> : null}
                </Text>
                {busy === member.principal_id ? <Text style={s.saving}>saving…</Text> : null}
              </View>
              <RolePicker
                value={member.role}
                disabled={isYou || busy === member.principal_id}
                onPick={(role) => void changeRole(member, role)}
              />
            </View>
          );
        })}
        {!members && !notManager ? (
          <View style={s.loading}>
            <Spinner size="small" />
          </View>
        ) : null}
      </View>

      <Spacer />

      <View style={s.actions}>
        <View style={s.links}>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("Dashboard")}>
            <Text style={s.link}>Dashboard</Text>
          </Pressable>
          <Pressable accessibilityRole="link" onPress={() => navigation.navigate("ReviewQueue")}>
            <Text style={s.link}>Review queue</Text>
          </Pressable>
        </View>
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

  member: { borderWidth: 1, borderColor: colors.navy15, borderRadius: radius.md, padding: 12 },
  memberHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  email: { flexShrink: 1, fontSize: 14, fontWeight: "600", color: colors.navyDark },
  you: { fontSize: 12, fontWeight: "400", color: colors.gray },
  saving: { fontSize: 11, color: colors.gray },

  roleRow: { flexDirection: "row", marginTop: 8, gap: 4 },
  pill: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  pillIdle: { borderColor: colors.navy25 },
  pillSelected: { borderColor: colors.navy, backgroundColor: colors.navy },
  pillPressed: { backgroundColor: colors.navy05 },
  pillDisabled: { opacity: 0.4 },
  pillLabel: { fontSize: 11, fontWeight: "600", color: colors.navy, textTransform: "capitalize" },
  pillLabelSelected: { fontSize: 11, fontWeight: "600", color: colors.white, textTransform: "capitalize" },
});

export default ManageTeamScreen;

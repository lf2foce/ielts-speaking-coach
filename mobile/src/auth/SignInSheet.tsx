import { useSignIn, useSignUp } from "@clerk/expo";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, TextInput, View } from "react-native";

import {
  Body,
  Card,
  ErrorText,
  Muted,
  PrimaryButton,
  SecondaryButton,
  Spinner,
  Title,
} from "../components/Shell";
import { colors, radius } from "../theme/tokens";

/** Signing in, on a phone.
 *
 * The web hands this to Clerk: `<SignInButton mode="modal">` opens Clerk's own
 * hosted form. There is no equivalent on Expo — Clerk's React Native SDK gives
 * you the hooks and expects the app to own the screen. So this is that screen.
 *
 * It uses the **email code** strategy and nothing else. Not laziness: a one-time
 * code needs no password for a fourteen-year-old to forget, no OAuth provider to
 * configure per centre, and — because it offers no third-party login at all — it
 * doesn't trip App Store guideline 4.8, which would otherwise require Sign in
 * with Apple alongside. Add providers later if a centre asks; the identity model
 * doesn't care which way Clerk authenticated someone (IDENTITY doc §3).
 *
 * Sign-in and sign-up are the same two taps. Clerk answers "no such user" when
 * the code is requested, and rather than making the learner start again under a
 * different button, that answer silently becomes a sign-up. Whether an account
 * already existed is our problem, not theirs.
 */

interface SignInSheetValue {
  openSignIn: () => void;
}

const SignInSheetContext = createContext<SignInSheetValue>({ openSignIn: () => {} });

export function useSignInSheet(): SignInSheetValue {
  return useContext(SignInSheetContext);
}

export function SignInSheetProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const openSignIn = useCallback(() => setOpen(true), []);
  const value = useMemo(() => ({ openSignIn }), [openSignIn]);

  return (
    <SignInSheetContext.Provider value={value}>
      {children}
      <Modal
        visible={open}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setOpen(false)}
      >
        {/* Remounted on each open (`key`), so a sheet dismissed halfway through
            doesn't reopen sitting on a stale code screen. */}
        {open ? <SignInForm key={String(open)} onClose={() => setOpen(false)} /> : null}
      </Modal>
    </SignInSheetContext.Provider>
  );
}

type Stage = "email" | "code";

function SignInForm({ onClose }: { onClose: () => void }) {
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();

  const [stage, setStage] = useState<Stage>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Which flow the code belongs to. The two verify differently, and guessing
   * wrong at step two rejects a perfectly good code. */
  const [flow, setFlow] = useState<"signIn" | "signUp">("signIn");

  const sendCode = async () => {
    setBusy(true);
    setError(null);
    try {
      const { error: signInError } = await signIn.emailCode.sendCode({
        emailAddress: email.trim(),
      });
      if (!signInError) {
        setFlow("signIn");
        setStage("code");
        return;
      }

      // Clerk answers "couldn't find your account" for an unknown address. That
      // is not a failure — it is a new learner, so send them down sign-up
      // instead of making them find a different button.
      if (!isUnknownAccount(signInError)) {
        setError(userMessage(signInError, "We couldn't send you a code."));
        return;
      }

      const { error: createError } = await signUp.create({ emailAddress: email.trim() });
      if (createError) {
        setError(userMessage(createError, "We couldn't create your account."));
        return;
      }
      const { error: sendError } = await signUp.verifications.sendEmailCode();
      if (sendError) {
        setError(userMessage(sendError, "We couldn't send you a code."));
        return;
      }
      setFlow("signUp");
      setStage("code");
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    try {
      const attempt =
        flow === "signIn"
          ? await signIn.emailCode.verifyCode({ code: code.trim() })
          : await signUp.verifications.verifyEmailCode({ code: code.trim() });

      if (attempt.error) {
        setError(userMessage(attempt.error, "That code didn't work. Check it and try again."));
        return;
      }

      // Verifying does not sign you in. `finalize()` is what turns a completed
      // attempt into the active session, and without it every screen still
      // thinks it is talking to a guest.
      const { error: finalizeError } =
        flow === "signIn" ? await signIn.finalize() : await signUp.finalize();
      if (finalizeError) {
        setError(userMessage(finalizeError, "We couldn't finish signing you in."));
        return;
      }

      // Whatever this device did as a guest is merged into the account by
      // AuthBridge, which is watching for exactly this.
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={s.sheet} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <View style={s.grabber} />
      <View style={s.content}>
        <Title>{stage === "email" ? "Sign in to save your results" : "Check your email"}</Title>
        <Body>
          {stage === "email"
            ? "We'll email you a code. No password to remember, and your results follow you to any device."
            : `We sent a six-digit code to ${email.trim()}.`}
        </Body>

        <Card style={s.field}>
          {stage === "email" ? (
            <TextInput
              style={s.input}
              placeholder="you@example.com"
              placeholderTextColor={colors.grayMuted}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
              textContentType="emailAddress"
              editable={!busy}
              onSubmitEditing={() => void sendCode()}
              returnKeyType="send"
            />
          ) : (
            <TextInput
              style={[s.input, s.codeInput]}
              placeholder="000000"
              placeholderTextColor={colors.grayMuted}
              value={code}
              onChangeText={setCode}
              keyboardType="number-pad"
              // iOS offers the code from the Messages/Mail banner with these two.
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              editable={!busy}
              onSubmitEditing={() => void verify()}
              returnKeyType="done"
            />
          )}
        </Card>

        {error ? <ErrorText>{error}</ErrorText> : null}
        {busy ? <Spinner size="small" /> : null}

        <View style={s.actions}>
          {stage === "email" ? (
            <PrimaryButton onPress={() => void sendCode()} disabled={busy || !email.includes("@")}>
              Email me a code
            </PrimaryButton>
          ) : (
            <PrimaryButton onPress={() => void verify()} disabled={busy || code.trim().length < 6}>
              Sign in
            </PrimaryButton>
          )}
          <SecondaryButton
            onPress={() => (stage === "code" ? setStage("email") : onClose())}
            disabled={busy}
          >
            {stage === "code" ? "Use a different email" : "Not now"}
          </SecondaryButton>
        </View>

        {/* The test doesn't need an account. Saying so here stops the sheet
            reading as a wall in front of the thing they came to do. */}
        <Muted center>You can take the test without signing in.</Muted>
      </View>
    </KeyboardAvoidingView>
  );
}

/** Clerk reports an unknown address as `form_identifier_not_found`. Matching on
 * the code rather than the message is the point of the code existing — the
 * message wording is explicitly not stable. */
function isUnknownAccount(error: { code?: string }): boolean {
  return error.code === "form_identifier_not_found";
}

/** `longMessage` is Clerk's user-facing wording and is worth preferring;
 * `message` is written for developers, so it is the last thing we'd show. */
function userMessage(error: { longMessage?: string; message?: string }, fallback: string): string {
  return error.longMessage ?? error.message ?? fallback;
}

const s = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background },
  grabber: {
    alignSelf: "center",
    marginTop: 10,
    width: 40,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.navy20,
  },
  content: { flex: 1, padding: 24, gap: 14 },
  field: { paddingVertical: 4 },
  input: { fontSize: 16, color: colors.navyDark, paddingVertical: 12, paddingHorizontal: 4 },
  codeInput: { fontSize: 24, letterSpacing: 8, textAlign: "center", fontVariant: ["tabular-nums"] },
  actions: { gap: 8, marginTop: 4 },
});

/** Kept here so the wording lives beside the sign-in wording. */
export function signedInLabel(email: string | null | undefined): string {
  return email ? `Signed in as ${email}` : "Signed in";
}

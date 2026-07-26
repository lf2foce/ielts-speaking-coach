import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { AuthBridge } from "./src/auth/AuthBridge";
import { SignInSheetProvider } from "./src/auth/SignInSheet";
import { ErrorBoundary } from "./src/components/ErrorBoundary";
import { Centered, PrimaryButton, Spinner } from "./src/components/Shell";
import { CLERK_PUBLISHABLE_KEY } from "./src/config/env";
import AppNavigator from "./src/navigation/AppNavigator";
import { colors } from "./src/theme/tokens";

/** Nothing renders until Clerk has decided whether there is a session, because
 * the alternative is worse than a spinner: `isSignedIn` is false while Clerk
 * loads, so a screen that fetched early would identify as a GUEST and show a
 * signed-in student an empty history. The web hits the same trap and guards it
 * per page; here it is guarded once, at the root.
 *
 * A cold start on a bad network can take a while, so after twelve seconds the
 * wait becomes something the user can act on rather than an indefinite spinner. */
function ClerkGate({ children }: { children: ReactNode }) {
  const { isLoaded } = useAuth();
  const [timedOut, setTimedOut] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (isLoaded) return;
    setTimedOut(false);
    const timer = setTimeout(() => setTimedOut(true), 12_000);
    return () => clearTimeout(timer);
  }, [isLoaded, attempt]);

  if (isLoaded) return <>{children}</>;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, padding: 24 }}>
      <Centered>
        {timedOut ? (
          <>
            <Text style={{ color: colors.gray, fontSize: 14, textAlign: "center" }}>
              This is taking longer than usual. Check your connection, then try again.
            </Text>
            <PrimaryButton onPress={() => setAttempt((a) => a + 1)}>Try again</PrimaryButton>
          </>
        ) : (
          <Spinner />
        )}
      </Centered>
    </View>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ErrorBoundary>
          <StatusBar style="dark" backgroundColor={colors.background} />
          <ClerkProvider publishableKey={CLERK_PUBLISHABLE_KEY} tokenCache={tokenCache}>
            <ClerkGate>
              <SignInSheetProvider>
                <AuthBridge />
                <AppNavigator />
              </SignInSheetProvider>
            </ClerkGate>
          </ClerkProvider>
        </ErrorBoundary>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

import { Component, type ErrorInfo, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { colors, radius } from "../theme/tokens";
import { Centered, PrimaryButton, Title } from "./Shell";

/** A render error on the web reloads away. On a phone it leaves a white screen
 * the user can only escape by force-quitting, and — worse for this app — a
 * candidate mid-test has no idea whether their recordings survived. They did:
 * every part is uploaded as it finishes, so anything already answered is on the
 * server. Say so, because the alternative is someone assuming they have to sit
 * the whole test again.
 *
 * The message is kept in development only; a candidate can do nothing with a
 * stack trace, and a name and email may be sitting in the props that produced
 * it.
 */
interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled render error", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={s.page}>
        <Centered>
          <Title center>Something went wrong</Title>
          <Text style={s.body}>
            Anything you had already finished was saved as you went, so nothing you said is lost.
          </Text>
          <PrimaryButton onPress={() => this.setState({ error: null })}>Start again</PrimaryButton>
        </Centered>
        {__DEV__ && (
          <ScrollView style={s.trace}>
            <Text style={s.traceText}>{error.stack ?? error.message}</Text>
          </ScrollView>
        )}
      </View>
    );
  }
}
const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background, padding: 24 },
  body: { fontSize: 14, color: colors.gray, textAlign: "center", lineHeight: 21 },
  trace: {
    maxHeight: 200,
    marginTop: 16,
    borderRadius: radius.md,
    backgroundColor: colors.navy05,
    padding: 12,
  },
  traceText: { fontSize: 10, color: colors.gray, fontFamily: "Menlo" },
});

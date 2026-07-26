import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import * as DocumentPicker from "expo-document-picker";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";

import { submitWriting, type WritingResult } from "../../api/total";
import {
  Body,
  Centered,
  ErrorText,
  Eyebrow,
  Logo,
  PrimaryButton,
  Screen,
  SecondaryButton,
  Spacer,
  Spinner,
  Title,
} from "../../components/Shell";
import type { MainTabParamList } from "../../navigation/types";
import { colors, radius } from "../../theme/tokens";
import { WritingResultView } from "./WritingResultView";

type Step = "intro" | "grading" | "result";

/** The browser filters by extension (`accept=".docx,.pdf,.txt"`); the phone's
 * picker filters by MIME type, and hands an extension list back as "no filter" —
 * every file on the device, most of which the grader can't read. */
const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

export function WriteScreen({ navigation }: BottomTabScreenProps<MainTabParamList, "Writing">) {
  const [step, setStep] = useState<Step>("intro");
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<DocumentPicker.DocumentPickerAsset | null>(null);
  const [result, setResult] = useState<WritingResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = prompt.trim().length > 0 && file !== null;

  const pick = async () => {
    let picked: DocumentPicker.DocumentPickerResult;
    try {
      picked = await DocumentPicker.getDocumentAsync({
        type: ACCEPTED_TYPES,
        // The essay usually lives in iCloud or Drive, outside anything this app
        // can read. Copying it into our cache first is what makes the upload
        // possible at all.
        copyToCacheDirectory: true,
      });
    } catch (err) {
      // A browser's file input cannot fail; a native picker can. A second tap
      // while the sheet is still opening rejects outright, and so does a
      // provider that refuses the intent. Unhandled it is a swallowed rejection
      // and the tap simply looks ignored, so it goes to the same error slot as
      // a failed grade.
      setError(err instanceof Error ? err.message : "We couldn't open your files.");
      return;
    }
    if (picked.canceled) return;
    setError(null);
    setFile(picked.assets[0] ?? null);
  };

  const submit = async () => {
    if (!file) return;
    setError(null);
    setStep("grading");
    try {
      setResult(await submitWriting(prompt, file));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setStep("result");
  };

  const reset = () => {
    setPrompt("");
    setFile(null);
    setResult(null);
    setError(null);
    setStep("intro");
  };

  if (step === "grading") {
    return (
      <Screen>
        <Centered>
          <View accessibilityRole="progressbar" accessibilityLabel="Grading in progress">
            <Spinner />
          </View>
          <Title center>Reading your writing…</Title>
          <Body center>Grading against the four IELTS criteria.</Body>
        </Centered>
      </Screen>
    );
  }

  if (step === "result") {
    return <WritingResultView result={result} error={error} onDone={reset} />;
  }

  return (
    <Screen>
      <KeyboardAvoidingView
        style={s.fill}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Logo />
        <Eyebrow>Writing · IELTS bands</Eyebrow>
        <View style={s.intro}>
          <Title center>Grade a piece of writing</Title>
          <Body center>
            Paste the question you were answering, upload your essay, and get a band for each of
            the four IELTS Writing criteria.
          </Body>
        </View>

        <View style={s.form}>
          <Text style={s.label}>The writing task</Text>
          <TextInput
            style={s.input}
            multiline
            textAlignVertical="top"
            placeholder="Paste the essay question or prompt here…"
            placeholderTextColor={colors.grayMuted}
            value={prompt}
            onChangeText={setPrompt}
          />

          <Pressable
            accessibilityRole="button"
            onPress={() => void pick()}
            style={({ pressed }) => [s.dropzone, pressed && s.dropzonePressed]}
          >
            <Text style={s.dropzoneLabel}>
              {file ? file.name : "Upload your essay (.docx, .pdf, .txt)"}
            </Text>
          </Pressable>

          {error ? <ErrorText>{error}</ErrorText> : null}
        </View>

        <Spacer />
        <View style={s.actions}>
          <PrimaryButton onPress={() => void submit()} disabled={!canSubmit}>
            Grade my writing →
          </PrimaryButton>
          <SecondaryButton onPress={() => navigation.navigate("Test")}>
            Back to start
          </SecondaryButton>
        </View>
      </KeyboardAvoidingView>
    </Screen>
  );
}

export default WriteScreen;

const s = StyleSheet.create({
  fill: { flex: 1 },
  intro: { marginTop: 12, gap: 8 },

  form: { marginTop: 24, gap: 12 },
  label: { fontSize: 12, fontWeight: "600", color: colors.navyDark },
  input: {
    height: 96,
    borderWidth: 1,
    borderColor: colors.navy20,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    lineHeight: 20,
    color: colors.navyDark,
  },

  dropzone: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: colors.navy30,
    borderRadius: radius.md,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  dropzonePressed: { backgroundColor: colors.navy05 },
  dropzoneLabel: { textAlign: "center", fontSize: 14, fontWeight: "600", color: colors.navy },

  actions: { gap: 8, paddingTop: 16 },
});

import { Linking, Platform } from "react-native";

import type { AudioRecorder } from "../audio/use-audio-recorder";
import { Centered, ErrorText, Muted, PrimaryButton, SecondaryButton, Spinner } from "./Shell";

/** Renders the mic-permission states so no step can strand a candidate on a
 * screen whose only button is disabled — the phone's copy of
 * `web/src/components/total/mic-gate.tsx`.
 *
 * One difference the phone forces: iOS asks for the microphone exactly once,
 * ever. After a refusal, "Try again" cannot re-prompt — it silently fails, and
 * the candidate taps it forever. So the recovery here is a link into Settings,
 * with the retry kept alongside for the case where the mic was simply busy.
 */
export function MicGate({ recorder }: { recorder: AudioRecorder }) {
  if (recorder.status === "error") {
    return (
      <Centered>
        <ErrorText>{recorder.error}</ErrorText>
        <Muted center>
          {Platform.OS === "ios"
            ? "iOS only asks once, so this has to be switched back on in Settings."
            : "Allow the microphone permission, then come back."}
        </Muted>
        <PrimaryButton onPress={() => void Linking.openSettings()}>Open Settings</PrimaryButton>
        <SecondaryButton onPress={() => void recorder.requestMic()}>Try again</SecondaryButton>
      </Centered>
    );
  }

  return (
    <Centered>
      <Spinner size="small" />
      <Muted>Checking your microphone…</Muted>
    </Centered>
  );
}

export function isMicBlocked(recorder: AudioRecorder) {
  return (
    recorder.status === "idle" || recorder.status === "requesting" || recorder.status === "error"
  );
}

"use client";

import { PrimaryButton } from "@/components/total/shell";
import type { AudioRecorder } from "@/hooks/use-audio-recorder";

/** Renders the mic-permission states so no step can strand a candidate on a
 * screen whose only button is disabled. Returns null once the mic is live,
 * meaning the caller should render its own content. */
export function MicGate({ recorder }: { recorder: AudioRecorder }) {
  if (recorder.status === "error") {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="text-sm font-semibold text-red-600">{recorder.error}</p>
        <PrimaryButton onClick={() => recorder.requestMic()}>Try again</PrimaryButton>
      </div>
    );
  }

  if (recorder.status === "idle" || recorder.status === "requesting") {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-sm text-total-gray">Checking your microphone…</p>
      </div>
    );
  }

  return null;
}

export function isMicBlocked(recorder: AudioRecorder) {
  return recorder.status === "idle" || recorder.status === "requesting" || recorder.status === "error";
}

"use client";

import { useEffect, useRef, useState } from "react";
import { PipecatClient, RTVIEvent } from "@pipecat-ai/client-js";
import { SmallWebRTCTransport } from "@pipecat-ai/small-webrtc-transport";
import { PartHeader, PrimaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

type Phase = "connecting" | "live" | "ended" | "error";

/** Part 2 — "Surprise me". The only part that is a conversation.
 *
 * Everywhere else the browser records an answer and uploads it. Here the
 * candidate has to *ask the examiner* questions, so a live bot answers them
 * over WebRTC and records their side of the call server-side. Nothing is
 * uploaded from this screen; by the time it closes, `part_2` is already stored
 * against the session.
 */
export function Part2Step({
  sessionId,
  claim,
  onComplete,
}: {
  sessionId: string | null;
  claim: string;
  onComplete: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [botSpeaking, setBotSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const clientRef = useRef<PipecatClient | null>(null);

  useEffect(() => {
    // A missing session is derived at render time, not set here — the examiner
    // simply never connects.
    if (!sessionId) return;

    // The session and claim go in the URL, not the body: the transport builds
    // the offer body itself and gives no hook to add fields to it.
    const url = new URL(`${API_BASE}/part2/offer`);
    url.searchParams.set("session_id", sessionId);
    url.searchParams.set("claim", claim);

    const client = new PipecatClient({
      transport: new SmallWebRTCTransport({ connectionUrl: url.toString() }),
      enableMic: true,
      enableCam: false,
    });
    clientRef.current = client;

    client.on(RTVIEvent.BotReady, () => setPhase("live"));
    client.on(RTVIEvent.BotStartedSpeaking, () => setBotSpeaking(true));
    client.on(RTVIEvent.BotStoppedSpeaking, () => setBotSpeaking(false));
    client.on(RTVIEvent.UserStartedSpeaking, () => setUserSpeaking(true));
    client.on(RTVIEvent.UserStoppedSpeaking, () => setUserSpeaking(false));
    // The bot ends the call itself once the candidate has asked enough
    // questions, so a disconnect is the normal way this part finishes.
    client.on(RTVIEvent.Disconnected, () => setPhase("ended"));
    client.on(RTVIEvent.Error, () => {
      setError("The examiner dropped out. Your answers so far are saved.");
      setPhase("error");
    });

    client.connect().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Couldn't reach the examiner.");
      setPhase("error");
    });

    return () => {
      client.disconnect().catch(() => {});
      clientRef.current = null;
    };
  }, [sessionId, claim]);

  const failure = sessionId
    ? phase === "error" && error
    : "This test isn't registered with the server, so the examiner can't join.";

  if (failure) {
    // The test carries on. Part 2 will simply be missing from the evidence,
    // which the scoring gate catches and holds for a human — better than
    // stranding the candidate here.
    return (
      <div className="flex flex-1 flex-col">
        <PartHeader eyebrow="Part 2 · Surprise me" />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <p className="text-sm font-semibold text-red-600">{failure}</p>
        </div>
        <PrimaryButton onClick={onComplete}>Continue →</PrimaryButton>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader eyebrow="Part 2 · Surprise me" />

      <div className="rounded-2xl bg-total-gold/10 p-4 text-sm text-total-navy-dark">
        &ldquo;{claim}&rdquo;
      </div>

      <p className="mt-4 text-sm font-semibold text-total-navy">Your turn to ask.</p>
      <p className="text-sm text-total-gray">
        Ask the examiner 2&ndash;3 follow-up questions about this. They&apos;ll answer you.
      </p>

      <div className="flex flex-1 flex-col items-center justify-center gap-2">
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <p className="text-xs font-medium text-total-navy">
          {phase === "connecting" && "Connecting to the examiner…"}
          {phase === "live" && botSpeaking && "The examiner is speaking…"}
          {phase === "live" && !botSpeaking && "Go ahead — ask your question."}
          {phase === "ended" && "That's Part 2 done."}
        </p>
      </div>

      <PrimaryButton onClick={onComplete} disabled={phase === "connecting"}>
        {phase === "ended" ? "Continue →" : "I've asked my questions →"}
      </PrimaryButton>
    </div>
  );
}

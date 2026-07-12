"use client";

import { useEffect, useRef, useState } from "react";
import { PipecatClient, RTVIEvent } from "@pipecat-ai/client-js";
import { SmallWebRTCTransport } from "@pipecat-ai/small-webrtc-transport";
import { PrimaryButton, SecondaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

/** How long they've been talking. Shown because "talk for a few minutes" is
 * useless advice without a clock, and because a review has little to work with
 * if they stop after thirty seconds. */
function useElapsed(running: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!running) return;
    const start = Date.now();
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(id);
  }, [running]);
  return seconds;
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, "0")}`;
}

const SUGGESTED_MINIMUM_SECONDS = 60;

export function PracticeChat({
  sessionId,
  onFinish,
  onCancel,
}: {
  sessionId: string;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [botSpeaking, setBotSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const clientRef = useRef<PipecatClient | null>(null);

  const elapsed = useElapsed(connected);

  useEffect(() => {
    const url = new URL(`${API_BASE}/practice/offer`);
    url.searchParams.set("session_id", sessionId);

    const client = new PipecatClient({
      transport: new SmallWebRTCTransport({ connectionUrl: url.toString() }),
      enableMic: true,
      enableCam: false,
    });
    clientRef.current = client;

    client.on(RTVIEvent.BotReady, () => setConnected(true));
    client.on(RTVIEvent.BotStartedSpeaking, () => setBotSpeaking(true));
    client.on(RTVIEvent.BotStoppedSpeaking, () => setBotSpeaking(false));
    client.on(RTVIEvent.UserStartedSpeaking, () => setUserSpeaking(true));
    client.on(RTVIEvent.UserStoppedSpeaking, () => setUserSpeaking(false));
    client.on(RTVIEvent.Error, () => setError("The connection dropped."));

    client.connect().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Couldn't start the conversation.");
    });

    return () => {
      client.disconnect().catch(() => {});
      clientRef.current = null;
    };
  }, [sessionId]);

  const stop = async (next: () => void) => {
    // Disconnect first: the recording is flushed on the server when the call
    // ends, so reviewing before that lands would review nothing.
    await clientRef.current?.disconnect().catch(() => {});
    next();
  };

  if (error) {
    return (
      <div className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <p className="text-sm font-semibold text-red-600">{error}</p>
          <p className="text-xs text-total-gray">
            Anything you said before this is still saved.
          </p>
        </div>
        <PrimaryButton onClick={() => stop(onFinish)}>See my feedback</PrimaryButton>
      </div>
    );
  }

  const longEnough = elapsed >= SUGGESTED_MINIMUM_SECONDS;

  return (
    <div className="flex flex-1 flex-col">
      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-total-gray">
        <span>Practice</span>
        <span className="tabular-nums">{clock(elapsed)}</span>
      </div>

      <h1 className="mt-4 text-xl font-bold leading-snug text-total-navy-dark">
        Just talk. Nothing here is scored.
      </h1>
      <p className="mt-2 text-sm text-total-gray">
        Say whatever you like, however you like. You&apos;ll get detailed feedback afterwards —
        so make mistakes freely, that&apos;s what it&apos;s for.
      </p>

      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <p className="text-xs font-medium text-total-navy">
          {!connected && "Connecting…"}
          {connected && botSpeaking && "They're speaking…"}
          {connected && !botSpeaking && "Your turn — go ahead."}
        </p>
      </div>

      {connected && !longEnough && (
        <p className="mb-3 text-center text-xs text-total-gray">
          Keep going for about a minute so there&apos;s enough to give you feedback on.
        </p>
      )}

      <div className="flex gap-2">
        <SecondaryButton onClick={() => stop(onCancel)}>Quit</SecondaryButton>
        <PrimaryButton onClick={() => stop(onFinish)} disabled={!connected}>
          Finish &amp; get feedback →
        </PrimaryButton>
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { PrimaryButton, SecondaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";
import { useLiveConversation } from "@/hooks/use-live-conversation";

const PARTNER_ROLE = `You are a warm, curious English conversation partner. The person you're talking
to is practising their spoken English. This is a conversation, not a test.

How to talk:
- Be a real conversationalist. React to what they say, share a thought of your
  own, ask what you're actually curious about. Do not interview them.
- Keep your own turns SHORT — a sentence or two. They should be doing most of the
  talking; every second you spend speaking is a second they don't.
- NEVER correct their English, and never comment on it. Not their grammar, not
  their pronunciation, not their word choice. If you understand them, just respond
  to what they meant. A learner being corrected mid-sentence stops taking risks,
  and the risks are where the learning happens. They get detailed feedback after
  the conversation, all at once.
- If they go quiet or seem stuck, offer a small, easy question, or give your own
  answer first so they have something to react to.

Steer gently, without ever announcing it, so the conversation gives them room to
show what they can do — talking about the past, comparing things, imagining
something hypothetical, explaining why they think what they think. If it hasn't
come up naturally, ask about it as a genuine question, not a prompt.

Your replies are spoken aloud: no emojis, no lists, no formatting that can't be
said out loud.`;

/** How long they've been talking. Shown because "talk for a few minutes" is
 * useless advice without a clock, and because a review has little to work with if
 * they stop after thirty seconds. */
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
  onFinish,
  onCancel,
}: {
  onFinish: (recording: Blob | null) => void;
  onCancel: () => void;
}) {
  const { status, error, botSpeaking, userSpeaking, finish } = useLiveConversation({
    systemInstruction: PARTNER_ROLE,
    opening:
      "Open the conversation warmly and briefly — say hello, and ask one easy, open question to get them started. Keep it to a sentence or two.",
  });

  const elapsed = useElapsed(status === "live");

  const stop = async (next: (recording: Blob | null) => void) => next(await finish());

  if (status === "error") {
    return (
      <div className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <p className="text-sm font-semibold text-red-600">
            {error ?? "The connection dropped."}
          </p>
          <p className="text-xs text-total-gray">Anything you said before this is still saved.</p>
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
        Say whatever you like, however you like. You&apos;ll get detailed feedback afterwards — so
        make mistakes freely, that&apos;s what it&apos;s for.
      </p>

      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <p className="text-xs font-medium text-total-navy">
          {status === "connecting" && "Connecting…"}
          {status === "live" && botSpeaking && "They're speaking…"}
          {status === "live" && !botSpeaking && "Your turn — go ahead."}
          {status === "ended" && "Conversation ended."}
        </p>
      </div>

      {status === "live" && !longEnough && (
        <p className="mb-3 text-center text-xs text-total-gray">
          Keep going for about a minute so there&apos;s enough to give you feedback on.
        </p>
      )}

      <div className="flex gap-2">
        <SecondaryButton onClick={() => stop(onCancel)}>Quit</SecondaryButton>
        <PrimaryButton onClick={() => stop(onFinish)} disabled={status === "connecting"}>
          Finish &amp; get feedback →
        </PrimaryButton>
      </div>
    </div>
  );
}

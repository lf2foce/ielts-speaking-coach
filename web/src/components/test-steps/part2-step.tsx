"use client";

import { PartHeader, PrimaryButton } from "@/components/total/shell";
import { MicOrb, VuBars } from "@/components/total/mic-orb";
import { useLiveConversation } from "@/hooks/use-live-conversation";

const MIN_QUESTIONS = 2;
const MAX_QUESTIONS = 3;

function examinerRole(claim: string) {
  return `You are the examiner in a spoken English placement test, in the part where
the roles are reversed: the CANDIDATE asks YOU the questions.

You have made this claim about yourself: "${claim}"

Your job:
- Answer each of their questions briefly and in character, staying consistent
  with that claim and with anything you have already said. Invent plausible
  detail; keep it light.
- Do NOT interview the candidate. Do not ask them questions back beyond a short,
  natural acknowledgement. This part exists to hear THEM form questions.
- Do NOT comment on, correct, or praise their English. Scoring happens later,
  separately, and a candidate who feels judged mid-test stops taking risks.
- If they stall, encourage them to ask you anything they're curious about — but
  do not supply the question for them. The question is the thing being assessed.
- Once they have asked ${MIN_QUESTIONS} to ${MAX_QUESTIONS} questions and you have
  answered, thank them warmly and tell them this part is done.

Your replies are spoken aloud: no emojis, no lists, no formatting that can't be
said out loud. Keep them to a sentence or two.`;
}

/** Part 2 — "Surprise me". The only part of the test that is a conversation.
 *
 * Everywhere else a question is read out and the answer is recorded. Here the
 * candidate has to *ask the examiner* questions — and something has to answer
 * them. Canned replies can't: you cannot predict what a candidate will ask.
 *
 * The browser talks to Gemini directly and records the candidate's own mic while
 * it does. That recording is uploaded as part_2 exactly like every other part, so
 * the scoring pipeline never learns this part was different.
 */
export function Part2Step({
  claim,
  onComplete,
}: {
  claim: string;
  onComplete: (recording: Blob | null) => void;
}) {
  const { status, error, botSpeaking, userSpeaking, finish } = useLiveConversation({
    systemInstruction: examinerRole(claim),
    opening:
      "Open by stating your claim in your own words, then invite the candidate to ask you about it.",
  });

  const done = async () => onComplete(await finish());

  if (status === "error") {
    return (
      <div className="flex flex-1 flex-col">
        <PartHeader eyebrow="Part 2 · Surprise me" />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <p className="text-sm font-semibold text-red-600">
            {error ?? "The examiner couldn't join."}
          </p>
          <p className="text-xs text-total-gray">
            The test carries on. A teacher will look at this part.
          </p>
        </div>
        {/* Never a dead end: a missing Part 2 shows up as missing audio at
            scoring time, which holds the result for a human — far better than
            stranding the candidate here. */}
        <PrimaryButton onClick={done}>Continue →</PrimaryButton>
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
        Ask the examiner {MIN_QUESTIONS}&ndash;{MAX_QUESTIONS} follow-up questions about this.
        They&apos;ll answer you.
      </p>

      <div className="flex flex-1 flex-col items-center justify-center gap-2">
        <MicOrb recording={userSpeaking} />
        <VuBars active={botSpeaking || userSpeaking} />
        <p className="text-xs font-medium text-total-navy">
          {status === "connecting" && "Connecting to the examiner…"}
          {status === "live" && botSpeaking && "The examiner is speaking…"}
          {status === "live" && !botSpeaking && "Go ahead — ask your question."}
          {status === "ended" && "That's Part 2 done."}
        </p>
      </div>

      <PrimaryButton onClick={done} disabled={status === "connecting"}>
        {status === "ended" ? "Continue →" : "I've asked my questions →"}
      </PrimaryButton>
    </div>
  );
}

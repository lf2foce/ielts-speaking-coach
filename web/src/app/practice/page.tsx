"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { PracticeChat } from "@/components/practice/practice-chat";
import { PracticeReviewView } from "@/components/practice/practice-review";
import {
  createPracticeSession,
  reviewPractice,
  uploadPart,
  type PracticeReview,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

type Step = "intro" | "chatting" | "reviewing" | "review";

export default function PracticePage() {
  const [step, setStep] = useState<Step>("intro");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [recording, setRecording] = useState<Blob | null>(null);
  const [review, setReview] = useState<PracticeReview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getAuthHeaders = useAuthHeaders();

  const start = async () => {
    setError(null);
    try {
      setSessionId(await createPracticeSession(await getAuthHeaders()));
      setStep("chatting");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep("review");
    }
  };

  const finish = (blob: Blob | null) => {
    setRecording(blob);
    setStep("reviewing");
  };

  // Upload, then review. The recording is made in the browser (Gemini only
  // listened; it kept nothing), so it has to land on the server before there is
  // anything to review.
  useEffect(() => {
    if (step !== "reviewing" || !sessionId) return;
    let cancelled = false;

    (async () => {
      if (!recording) throw new Error("Nothing was recorded in that conversation.");
      await uploadPart(sessionId, "conversation", "Free practice conversation", [recording]);
      return reviewPractice(sessionId);
    })()
      .then((r) => {
        if (cancelled) return;
        setReview(r);
        setStep("review");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStep("review");
      });

    return () => {
      cancelled = true;
    };
  }, [step, sessionId, recording]);

  const reset = () => {
    setSessionId(null);
    setRecording(null);
    setReview(null);
    setError(null);
    setStep("intro");
  };

  if (step === "intro") {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <p className="text-center text-[11px] font-bold uppercase tracking-wider text-total-gold">
            Practice · not scored
          </p>
          <h1 className="mt-3 text-center text-2xl font-bold text-total-navy-dark">
            Talk to someone in English
          </h1>
          <p className="mt-3 text-center text-sm leading-relaxed text-total-gray">
            Have a real conversation for a few minutes about whatever you like. Nobody is
            marking you and nothing here decides anything.
          </p>
          <p className="mt-3 text-center text-sm leading-relaxed text-total-gray">
            Afterwards you&apos;ll get specific feedback — the words that didn&apos;t land, the
            grammar to fix, what to practise next.
          </p>

          {error && <p className="mt-4 text-center text-xs font-semibold text-red-600">{error}</p>}

          <div className="mt-auto flex flex-col gap-2 pt-6">
            <PrimaryButton onClick={start}>Start talking →</PrimaryButton>
            <Link
              href="/"
              className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Take the placement test instead
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      {step === "chatting" && sessionId && (
        <PracticeChat onFinish={finish} onCancel={() => reset()} />
      )}

      {step === "reviewing" && (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <div
            className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy"
            role="status"
            aria-label="Review in progress"
          />
          <h1 className="text-xl font-bold text-total-navy-dark">Listening back…</h1>
          <p className="text-sm text-total-gray">
            Going through what you said, word by word.
          </p>
        </div>
      )}

      {step === "review" && (
        <PracticeReviewView review={review} error={error} onDone={reset} />
      )}
    </Shell>
  );
}

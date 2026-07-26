"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import {
  NotAReviewerError,
  fetchReviewQueue,
  getResult,
  releaseResult,
  type HeldItem,
  type ScoreResult,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

type View =
  | { kind: "list" }
  | { kind: "loading-detail" }
  | { kind: "detail"; item: HeldItem; result: ScoreResult }
  | { kind: "error"; message: string };

/** The scores a teacher reads to decide whether a held result stands. A teacher-
 * facing cut of the same numbers the student sees, framed around the decision. */
function ScoreSummary({ result }: { result: ScoreResult }) {
  const { pathways, ielts } = result;
  const criteria: [string, number][] = [
    ["Fluency & coherence", ielts.fluency_coherence.score],
    ["Lexical resource", ielts.lexical_resource.score],
    ["Grammatical range", ielts.grammatical_range_accuracy.score],
    ["Pronunciation", ielts.pronunciation.score],
  ];
  return (
    <div className="mt-3 grid grid-cols-2 gap-3">
      <div className="rounded-2xl border border-total-navy/15 p-3 text-center">
        <p className="text-2xl font-bold text-total-navy-dark">{pathways.level}</p>
        <p className="text-xs text-total-gray">{pathways.total} / 25 · Pathways</p>
      </div>
      <div className="rounded-2xl border border-total-navy/15 p-3 text-center">
        <p className="text-2xl font-bold tabular-nums text-total-navy-dark">
          {ielts.overall_band}
        </p>
        <p className="text-xs text-total-gray">IELTS band</p>
      </div>
      <dl className="col-span-2 rounded-2xl border border-total-navy/15 p-3 text-xs">
        {criteria.map(([label, band]) => (
          <div key={label} className="flex justify-between py-0.5">
            <dt className="text-total-gray">{label}</dt>
            <dd className="font-semibold tabular-nums text-total-navy-dark">{band}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function ReviewPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  const [items, setItems] = useState<HeldItem[] | null>(null);
  const [notReviewer, setNotReviewer] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  const [releasing, setReleasing] = useState(false);

  const load = useCallback(() => {
    getAuthHeaders()
      .then((h) => fetchReviewQueue(h))
      .then((q) => {
        setItems(q);
        setNotReviewer(false);
        setLoadError(null);
      })
      .catch((err) => {
        if (err instanceof NotAReviewerError) setNotReviewer(true);
        else setLoadError(err instanceof Error ? err.message : String(err));
      });
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    load();
  }, [isLoaded, isSignedIn, load]);

  const open = async (item: HeldItem) => {
    setView({ kind: "loading-detail" });
    try {
      const result = await getResult(item.session_id, await getAuthHeaders());
      setView({ kind: "detail", item, result });
    } catch (err) {
      setView({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const release = async (item: HeldItem) => {
    setReleasing(true);
    try {
      await releaseResult(item.session_id, await getAuthHeaders());
      setItems((prev) => prev?.filter((i) => i.session_id !== item.session_id) ?? null);
      setView({ kind: "list" });
    } catch (err) {
      setView({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    } finally {
      setReleasing(false);
    }
  };

  // --- gates before the queue ---

  if (isLoaded && !isSignedIn) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Reviewer sign-in</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            Confirming held results is for teachers. Sign in to see your centre&apos;s queue.
          </p>
          <div className="mt-auto flex flex-col gap-2 pt-6">
            <SignInButton mode="modal">
              <PrimaryButton>Sign in</PrimaryButton>
            </SignInButton>
            <Link
              href="/"
              className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to start
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  if (notReviewer) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Not a reviewer</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            This account isn&apos;t set up to review results. Ask your centre to grant reviewer
            access.
          </p>
          <div className="mt-auto pt-6">
            <Link
              href="/"
              className="block rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to start
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  if (view.kind === "detail") {
    const { item, result } = view;
    return (
      <Shell>
        <div className="flex flex-1 flex-col overflow-y-auto">
          <h1 className="text-lg font-bold text-total-navy-dark">
            {item.candidate.full_name || "Candidate"}
          </h1>
          {item.candidate.email && (
            <p className="text-xs text-total-gray">{item.candidate.email}</p>
          )}

          <div className="mt-3 rounded-2xl border border-total-gold bg-total-gold/10 p-3">
            <p className="text-xs font-bold uppercase tracking-wide text-total-navy-dark">
              Held because
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-total-navy-dark">
              {item.hold_reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>

          <ScoreSummary result={result} />

          <div className="mt-auto flex flex-col gap-2 pt-4">
            <PrimaryButton onClick={() => release(item)} disabled={releasing}>
              {releasing ? "Releasing…" : "Release to student"}
            </PrimaryButton>
            <button
              type="button"
              onClick={() => setView({ kind: "list" })}
              className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to queue
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  if (view.kind === "loading-detail") {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
        </div>
      </Shell>
    );
  }

  if (view.kind === "error") {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <h1 className="text-lg font-bold text-total-navy-dark">Something went wrong</h1>
          <p className="mt-2 text-sm text-total-gray">{view.message}</p>
          <div className="mt-auto pt-4">
            <PrimaryButton onClick={() => setView({ kind: "list" })}>Back to queue</PrimaryButton>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex flex-1 flex-col">
        <Logo />
        <h1 className="text-xl font-bold text-total-navy-dark">Review queue</h1>
        <p className="mt-1 text-sm text-total-gray">
          Results held for a teacher to confirm before they reach the student.
        </p>

        <div className="mt-5 flex flex-1 flex-col gap-2 overflow-y-auto">
          {loadError && <p className="text-sm font-semibold text-red-600">{loadError}</p>}
          {items && items.length === 0 && (
            <p className="text-sm text-total-gray">Nothing to review. The queue is clear.</p>
          )}
          {items?.map((item) => (
            <button
              key={item.session_id}
              type="button"
              onClick={() => open(item)}
              className="w-full rounded-xl border border-total-navy/15 p-3 text-left transition hover:border-total-navy/40"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-total-navy-dark">
                  {item.candidate.full_name || "Candidate"}
                </span>
                <span className="text-xs text-total-gray">{formatDate(item.created_at)}</span>
              </div>
              <p className="mt-1 line-clamp-2 text-xs text-total-gray">
                {item.hold_reasons.join(" · ")}
              </p>
            </button>
          ))}
          {!items && !loadError && (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2 pt-2">
          {/* Self-gating: a plain teacher who taps this is told they aren't a
              manager, so it's safe to show to every reviewer. */}
          <Link
            href="/manage"
            className="text-center text-xs font-semibold text-total-gray underline-offset-2 hover:underline"
          >
            Manage team
          </Link>
          <Link
            href="/"
            className="block rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
          >
            Back to start
          </Link>
        </div>
      </div>
    </Shell>
  );
}

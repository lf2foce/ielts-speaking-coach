"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { TenantSwitcher } from "@/components/total/tenant-switcher";
import {
  NotAReviewerError,
  fetchParts,
  fetchPartAudio,
  fetchReviewQueue,
  getResult,
  releaseResult,
  type CriterionScore,
  type HeldItem,
  type PartRef,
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
  | { kind: "detail"; item: HeldItem; result: ScoreResult; parts: PartRef[] }
  | { kind: "error"; message: string };

function prettyPart(id: string): string {
  if (id === "conversation") return "Conversation";
  const m = id.match(/^part_(\d+)$/);
  return m ? `Part ${m[1]}` : id;
}

/** One part's recording, fetched on demand — a teacher rarely needs to hear all
 * five, so nothing downloads until they ask. The blob URL is revoked on unmount. */
function PartAudio({
  sessionId,
  part,
  getAuthHeaders,
}: {
  sessionId: string;
  part: PartRef;
  getAuthHeaders: () => Promise<Record<string, string>>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  const load = async () => {
    setLoading(true);
    setErr(null);
    try {
      setUrl(await fetchPartAudio(sessionId, part.part_id, await getAuthHeaders()));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border-t border-total-navy/10 py-2 first:border-t-0">
      <p className="text-xs font-semibold text-total-navy-dark">{prettyPart(part.part_id)}</p>
      {url ? (
        <audio controls autoPlay src={url} className="mt-1 h-9 w-full" />
      ) : (
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="mt-1 text-xs font-semibold text-total-navy underline-offset-2 hover:underline disabled:opacity-50"
        >
          {loading ? "Loading…" : "▶ Listen"}
        </button>
      )}
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

/** Why the graders scored each criterion — the quotes they cited and how sure
 * they were. Low confidence (under the 0.6 hold threshold) is flagged, since it's
 * often the reason the result was held. */
function GraderEvidence({ result }: { result: ScoreResult }) {
  const criteria: [string, CriterionScore][] = [
    ["Fluency & coherence", result.ielts.fluency_coherence],
    ["Lexical resource", result.ielts.lexical_resource],
    ["Grammatical range", result.ielts.grammatical_range_accuracy],
    ["Pronunciation", result.ielts.pronunciation],
  ];
  return (
    <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
        What the graders cited
      </p>
      <div className="space-y-2.5">
        {criteria.map(([label, c]) => {
          const lowConf = c.confidence < 0.6;
          return (
            <div key={label}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-total-navy-dark">{label}</span>
                <span className="text-[11px] tabular-nums text-total-gray">
                  band {c.score} ·{" "}
                  <span className={lowConf ? "font-bold text-amber-600" : ""}>
                    {Math.round(c.confidence * 100)}% sure
                  </span>
                </span>
              </div>
              <ul className="mt-0.5 space-y-0.5">
                {c.cited_evidence.map((e, i) => (
                  <li key={i} className="text-[11px] leading-snug text-total-gray">
                    <span className="font-semibold text-total-navy-dark">{e.indicator}:</span>{" "}
                    &ldquo;{e.evidence}&rdquo;
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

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
      const headers = await getAuthHeaders();
      const [result, parts] = await Promise.all([
        getResult(item.session_id, headers),
        fetchParts(item.session_id, headers),
      ]);
      setView({ kind: "detail", item, result, parts });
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
    const { item, result, parts } = view;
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

          {parts.length > 0 && (
            <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-total-gray">
                Listen back
              </p>
              {parts.map((part) => (
                <PartAudio
                  key={part.part_id}
                  sessionId={item.session_id}
                  part={part}
                  getAuthHeaders={getAuthHeaders}
                />
              ))}
            </div>
          )}

          <GraderEvidence result={result} />

          <div className="mt-4 flex flex-col gap-2 pt-2">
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
        <TenantSwitcher />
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
          {/* Self-gating links: each page tells a caller without the right role. */}
          <div className="flex justify-center gap-4 text-xs font-semibold text-total-gray">
            <Link href="/dashboard" className="underline-offset-2 hover:underline">
              Dashboard
            </Link>
            <Link href="/manage" className="underline-offset-2 hover:underline">
              Manage team
            </Link>
          </div>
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

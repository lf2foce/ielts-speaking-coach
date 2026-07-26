"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { ResultStep } from "@/components/test-steps/result-step";
import { PracticeReviewView } from "@/components/practice/practice-review";
import { WritingResultView } from "@/components/writing/writing-result";
import {
  fetchHistory,
  getResult,
  getReview,
  getWriting,
  type HistoryItem,
  type PracticeReview,
  type ScoreResult,
  type WritingResult,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

type View =
  | { kind: "list" }
  | { kind: "loading-detail" }
  | { kind: "placement"; result: ScoreResult }
  | { kind: "practice"; review: PracticeReview }
  | { kind: "writing"; result: WritingResult }
  | { kind: "error"; message: string };

function formatDate(iso: string): string {
  // Fixed locale + UTC so the server and client render the same string (no
  // hydration mismatch), and so two people see the same date.
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

const MODE_LABEL: Record<HistoryItem["mode"], string> = {
  placement: "Placement test",
  practice: "Practice",
  writing: "Writing",
};

/** The bands a student has earned, oldest first — placements' IELTS band and
 * writings' overall band on the same 0-9 scale. Practices carry no band. */
function bandTrend(items: HistoryItem[]): { band: number; mode: HistoryItem["mode"] }[] {
  return items
    .map((item) => {
      const band = item.result?.ielts_band ?? item.writing?.overall_band ?? null;
      return band != null ? { band, mode: item.mode } : null;
    })
    .filter((x): x is { band: number; mode: HistoryItem["mode"] } => x !== null)
    .reverse(); // the list arrives newest-first
}

/** A compact "your bands over time" strip. Only shown once there are two banded
 * results — one point isn't a trend. Pure render over the already-fetched list. */
function ProgressStrip({ items }: { items: HistoryItem[] }) {
  const trend = bandTrend(items);
  if (trend.length < 2) return null;

  const first = trend[0].band;
  const latest = trend[trend.length - 1].band;
  const delta = Math.round((latest - first) * 10) / 10;

  return (
    <div className="mt-4 rounded-2xl border border-total-navy/15 p-3">
      <div className="flex items-baseline justify-between">
        <p className="text-xs font-bold uppercase tracking-wide text-total-gray">Your progress</p>
        <p className="text-xs font-semibold text-total-navy-dark">
          {delta > 0 ? `+${delta}` : delta} since your first
        </p>
      </div>
      <div className="mt-2 flex h-14 items-end gap-1">
        {trend.map((point, i) => (
          <div key={i} className="flex flex-1 flex-col items-center gap-0.5">
            {i === trend.length - 1 && (
              <span className="text-[10px] font-bold tabular-nums text-total-navy">
                {point.band}
              </span>
            )}
            <div
              className={`w-full rounded-t ${
                i === trend.length - 1 ? "bg-total-navy" : "bg-total-navy/25"
              }`}
              style={{ height: `${Math.max((point.band / 9) * 44, 3)}px` }}
              title={`${MODE_LABEL[point.mode]}: band ${point.band}`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function HistoryRow({ item, onOpen }: { item: HistoryItem; onOpen: () => void }) {
  const scored = item.result || item.review || item.writing;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!scored}
      className="w-full rounded-xl border border-total-navy/15 p-3 text-left transition enabled:hover:border-total-navy/40 disabled:opacity-60"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wide text-total-gray">
          {MODE_LABEL[item.mode]}
        </span>
        <span className="text-xs text-total-gray">{formatDate(item.created_at)}</span>
      </div>

      {item.writing && (
        <div className="mt-1 flex items-center gap-2">
          <span className="text-sm font-bold text-total-navy-dark">
            Band {item.writing.overall_band}
          </span>
          <span className="text-xs text-total-gray">IELTS Writing</span>
          {item.writing.held && (
            <span className="rounded-full bg-total-gold/15 px-2 py-0.5 text-[10px] font-semibold text-total-navy-dark">
              indicative
            </span>
          )}
        </div>
      )}

      {item.result && (
        <div className="mt-1 flex items-center gap-2">
          <span className="text-sm font-bold text-total-navy-dark">
            {item.result.pathways_level} · {item.result.pathways_total}/25
          </span>
          {item.result.ielts_band != null && (
            <span className="text-sm text-total-gray">band {item.result.ielts_band}</span>
          )}
          {item.result.held && (
            <span className="rounded-full bg-total-gold/15 px-2 py-0.5 text-[10px] font-semibold text-total-navy-dark">
              teacher confirming
            </span>
          )}
        </div>
      )}

      {item.review && (
        <p className="mt-1 line-clamp-2 text-xs text-total-gray">{item.review.summary}</p>
      )}

      {!scored && (
        <p className="mt-1 text-xs italic text-total-gray">
          {item.status === "collecting" ? "not finished" : "no result"}
        </p>
      )}
    </button>
  );
}

export default function HistoryPage() {
  const [items, setItems] = useState<HistoryItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });

  const { isLoaded } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  // Wait for Clerk to load before fetching: firing early would resolve to the
  // guest id even for a signed-in user (isSignedIn is false until loaded) and list
  // the wrong history. Re-runs when auth settles or changes (e.g. after sign-in),
  // so signing in reloads the list under the account.
  useEffect(() => {
    if (!isLoaded) return;
    getAuthHeaders()
      .then((headers) => fetchHistory(headers))
      .then(setItems)
      .catch((err) => setListError(err instanceof Error ? err.message : String(err)));
  }, [isLoaded, getAuthHeaders]);

  const open = async (item: HistoryItem) => {
    setView({ kind: "loading-detail" });
    try {
      const headers = await getAuthHeaders();
      if (item.mode === "placement") {
        setView({ kind: "placement", result: await getResult(item.session_id, headers) });
      } else if (item.mode === "writing") {
        setView({ kind: "writing", result: await getWriting(item.session_id, headers) });
      } else {
        setView({ kind: "practice", review: await getReview(item.session_id, headers) });
      }
    } catch (err) {
      setView({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const backToList = () => setView({ kind: "list" });

  if (view.kind === "placement") {
    return (
      <Shell>
        <ResultStep result={view.result} error={null} onDone={backToList} />
      </Shell>
    );
  }
  if (view.kind === "practice") {
    return (
      <Shell>
        <PracticeReviewView review={view.review} error={null} onDone={backToList} />
      </Shell>
    );
  }
  if (view.kind === "writing") {
    return (
      <Shell>
        <WritingResultView result={view.result} error={null} onDone={backToList} />
      </Shell>
    );
  }
  if (view.kind === "error") {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <h1 className="text-lg font-bold text-total-navy-dark">Couldn&apos;t open that</h1>
          <p className="mt-2 text-sm text-total-gray">{view.message}</p>
          <div className="mt-auto pt-4">
            <PrimaryButton onClick={backToList}>Back</PrimaryButton>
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

  return (
    <Shell>
      <div className="flex flex-1 flex-col">
        <Logo />
        <h1 className="text-xl font-bold text-total-navy-dark">Your history</h1>
        <p className="mt-1 text-sm text-total-gray">Every test and practice you&apos;ve done.</p>

        {items && <ProgressStrip items={items} />}

        <div className="mt-4 flex flex-1 flex-col gap-2 overflow-y-auto">
          {listError && <p className="text-sm font-semibold text-red-600">{listError}</p>}
          {items && items.length === 0 && (
            <p className="text-sm text-total-gray">
              Nothing yet. Take a test or practise, and it&apos;ll show up here.
            </p>
          )}
          {items?.map((item) => (
            <HistoryRow key={item.session_id} item={item} onOpen={() => open(item)} />
          ))}
          {!items && !listError && (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
            </div>
          )}
        </div>

        <div className="mt-4 pt-2">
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

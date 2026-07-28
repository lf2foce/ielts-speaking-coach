"use client";

import Link from "next/link";
import { PrimaryButton } from "@/components/total/shell";
import type { ScoreResult } from "@/lib/api";

/** A held result is not a failure — it means the graders disagreed, or the
 * evidence was too thin to release a placement automatically. The candidate is
 * told a teacher will confirm it; the reasons are for the review queue, not for
 * them. */
function HeldNotice() {
  return (
    <div className="rounded-2xl border border-total-gold bg-total-gold/10 p-3 text-center text-xs font-semibold text-total-navy-dark">
      A teacher is confirming your result before it&apos;s final.
    </div>
  );
}

export function ResultStep({
  result,
  error,
  onDone,
}: {
  result: ScoreResult | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <div className="flex flex-1 flex-col">
        <h1 className="text-lg font-bold text-total-navy-dark">We couldn&apos;t score this test</h1>
        <p className="mt-3 text-sm text-total-gray">{error}</p>
        <p className="mt-3 text-sm text-total-gray">
          Your recordings were saved. A teacher can score the test from them, so nothing you
          said is lost.
        </p>
        <div className="mt-auto pt-4">
          <PrimaryButton onClick={onDone}>Done</PrimaryButton>
        </div>
      </div>
    );
  }

  if (!result) return null;

  const { pathways, ielts, feedback, held } = result;

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <h1 className="text-lg font-bold text-total-navy-dark">Your result</h1>

      {held && (
        <div className="mt-3">
          <HeldNotice />
        </div>
      )}

      <div className="mt-4 rounded-2xl border border-total-navy/15 p-4 text-center">
        <p className="text-4xl font-extrabold tabular-nums text-total-navy">
          {pathways.total} / 25
        </p>
        <p className="text-xs text-total-gray">Pathways speaking score</p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-total-navy/15 p-3 text-center">
          <p className="text-2xl font-bold text-total-navy-dark">{pathways.level}</p>
          <p className="text-xs text-total-gray">Level</p>
        </div>
        <div className="rounded-2xl border border-total-navy/15 p-3 text-center">
          <p className="text-2xl font-bold tabular-nums text-total-navy-dark">
            {ielts.overall_band}
          </p>
          <p className="text-xs text-total-gray">IELTS band*</p>
        </div>
      </div>

      <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
          Band per criterion
        </p>
        <dl className="space-y-1 text-xs">
          {[
            ["Fluency & coherence", ielts.fluency_coherence.score],
            ["Lexical resource", ielts.lexical_resource.score],
            ["Grammatical range", ielts.grammatical_range_accuracy.score],
            ["Pronunciation", ielts.pronunciation.score],
          ].map(([label, band]) => (
            <div key={label as string} className="flex justify-between">
              <dt className="text-total-gray">{label}</dt>
              <dd className="font-semibold tabular-nums text-total-navy-dark">{band}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="mt-3 rounded-2xl bg-total-navy/5 p-3">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
          Work on next
        </p>
        <ul className="space-y-2 text-xs text-total-navy-dark">
          {feedback.priorities.map((p) => (
            <li key={p.criterion}>
              <span className="font-semibold">{p.criterion}</span> — {p.advice[0]}
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-total-gray">
        *Band is indicative — Academic team only.
      </p>

      <div className="mt-auto flex flex-col gap-2 pt-4">
        <Link
          href={`/report/${result.session_id}`}
          className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
        >
          Xem báo cáo đầy đủ · Full report →
        </Link>
        <PrimaryButton onClick={onDone}>Done</PrimaryButton>
      </div>
    </div>
  );
}

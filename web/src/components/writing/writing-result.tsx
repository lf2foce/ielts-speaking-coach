"use client";

import Link from "next/link";
import { PrimaryButton } from "@/components/total/shell";
import type { WritingResult } from "@/lib/api";

/** A writing band is indicative, not a formal placement — the grader may have been
 * unsure, or the essay too short. Unlike a held speaking test there's no teacher
 * queue for writing yet, so this says what to do (ask a teacher) rather than
 * promising one is already looking. */
function IndicativeNotice({ reasons }: { reasons: string[] }) {
  return (
    <div className="mt-3 rounded-2xl border border-total-gold bg-total-gold/10 p-3 text-xs text-total-navy-dark">
      <p className="font-semibold">This band is indicative — a teacher can double-check.</p>
      {reasons.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function WritingResultView({
  result,
  error,
  onDone,
}: {
  result: WritingResult | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <div className="flex flex-1 flex-col">
        <h1 className="text-lg font-bold text-total-navy-dark">We couldn&apos;t grade that</h1>
        <p className="mt-3 text-sm text-total-gray">{error}</p>
        <div className="mt-auto pt-4">
          <PrimaryButton onClick={onDone}>Back</PrimaryButton>
        </div>
      </div>
    );
  }

  if (!result) return null;

  const { writing, feedback, held, hold_reasons } = result;
  const criteria: [string, number][] = [
    ["Task response", writing.task_response.score],
    ["Coherence & cohesion", writing.coherence_cohesion.score],
    ["Lexical resource", writing.lexical_resource.score],
    ["Grammatical range", writing.grammatical_range_accuracy.score],
  ];

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <h1 className="text-lg font-bold text-total-navy-dark">Your writing result</h1>

      {held && <IndicativeNotice reasons={hold_reasons} />}

      <div className="mt-4 rounded-2xl border border-total-navy/15 p-4 text-center">
        <p className="text-4xl font-extrabold tabular-nums text-total-navy">
          {writing.overall_band}
        </p>
        <p className="text-xs text-total-gray">IELTS Writing band*</p>
      </div>

      <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
          Band per criterion
        </p>
        <dl className="space-y-1 text-xs">
          {criteria.map(([label, band]) => (
            <div key={label} className="flex justify-between">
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
        *Graded against the IELTS Writing public band descriptors — indicative, for
        guidance. A teacher confirms placement.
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

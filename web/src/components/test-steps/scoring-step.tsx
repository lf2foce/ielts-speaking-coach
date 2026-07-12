"use client";

/** Held while the dual-grader pipeline runs (transcription, computed features,
 * two independent graders, consistency gate). Real work, so no fake progress
 * bar — a bar that fills on a timer while a request is still in flight tells
 * the candidate a lie. */
export function ScoringStep() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-2 text-center">
      <div
        className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy"
        role="status"
        aria-label="Marking in progress"
      />
      <h1 className="text-xl font-bold text-total-navy-dark">Marking with the Pathways rubric…</h1>
      <p className="text-sm leading-relaxed text-total-gray">
        Parts 1&ndash;5 (0&ndash;3 each) + fluency, grammar, vocabulary, pronunciation, task
        fulfilment (0&ndash;2 each)
      </p>
      <p className="text-xs text-total-gray">Usually under a minute</p>
    </div>
  );
}

"use client";

import { PrimaryButton } from "@/components/total/shell";
import { TranscriptView, type TranscriptQuote } from "@/components/report/transcript-view";
import type { PracticeReview } from "@/lib/api";

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  if (count === 0) return null;
  return (
    <section className="mt-4">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">{title}</h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

/** A correction the learner can act on: what they said, what to say instead, and
 * the reason — quoted, never generalised. */
function Fix({ said, better, why }: { said: string; better: string; why: string }) {
  return (
    <div className="rounded-xl border border-total-navy/15 p-3 text-xs">
      <p className="text-total-gray line-through decoration-red-400/60">{said}</p>
      <p className="mt-1 font-semibold text-total-navy-dark">{better}</p>
      <p className="mt-1 text-total-gray">{why}</p>
    </div>
  );
}

export function PracticeReviewView({
  review,
  error,
  onDone,
}: {
  review: PracticeReview | null;
  error: string | null;
  onDone: () => void;
}) {
  if (error) {
    return (
      <div className="flex flex-1 flex-col">
        <h1 className="text-lg font-bold text-total-navy-dark">
          We couldn&apos;t review that conversation
        </h1>
        <p className="mt-3 text-sm text-total-gray">{error}</p>
        <div className="mt-auto pt-4">
          <PrimaryButton onClick={onDone}>Back</PrimaryButton>
        </div>
      </div>
    );
  }

  if (!review) return null;

  const { coaching, features } = review;

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <h1 className="text-lg font-bold text-total-navy-dark">How that went</h1>
      <p className="mt-2 text-sm leading-relaxed text-total-navy-dark">{coaching.summary}</p>

      {/* Measured, not judged — so it's shown as fact, separately from the advice. */}
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[
          [`${Math.round(features.speaking_time_s)}s`, "you spoke"],
          [`${features.word_count}`, "words"],
          [`${Math.round(features.speech_rate_wpm)}`, "words/min"],
        ].map(([value, label]) => (
          <div key={label} className="rounded-xl border border-total-navy/15 p-2">
            <dt className="text-lg font-bold tabular-nums text-total-navy">{value}</dt>
            <dd className="text-[10px] uppercase tracking-wide text-total-gray">{label}</dd>
          </div>
        ))}
      </dl>

      <Section title="What you did well" count={coaching.strengths.length}>
        <ul className="space-y-1 text-xs text-total-navy-dark">
          {coaching.strengths.map((s) => (
            <li key={s} className="rounded-xl bg-total-navy/5 p-2">
              {s}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Grammar" count={coaching.grammar.length}>
        {coaching.grammar.map((g) => (
          <Fix key={g.said} said={g.said} better={g.correction} why={g.pattern} />
        ))}
      </Section>

      <Section title="Word choice" count={coaching.word_choice.length}>
        {coaching.word_choice.map((w) => (
          <Fix key={w.said} said={w.said} better={w.better} why={w.why} />
        ))}
      </Section>

      <Section title="Pronunciation" count={coaching.pronunciation.length}>
        {coaching.pronunciation.map((p) => (
          <div key={p.word} className="rounded-xl border border-total-navy/15 p-3 text-xs">
            <p className="font-semibold text-total-navy-dark">
              {p.word} <span className="font-normal text-total-gray">→ heard as “{p.heard_as}”</span>
            </p>
            <p className="mt-1 text-total-gray">{p.tip}</p>
          </div>
        ))}
      </Section>

      <Section title="Fluency" count={coaching.fluency_note ? 1 : 0}>
        <p className="rounded-xl bg-total-navy/5 p-3 text-xs text-total-navy-dark">
          {coaching.fluency_note}
        </p>
      </Section>

      <Section title="Work on next" count={coaching.work_on_next.length}>
        <ol className="space-y-1 text-xs text-total-navy-dark">
          {coaching.work_on_next.map((w, i) => (
            <li key={w} className="flex gap-2 rounded-xl border border-total-gold/50 bg-total-gold/10 p-2">
              <span className="font-bold text-total-gold">{i + 1}</span>
              <span>{w}</span>
            </li>
          ))}
        </ol>
      </Section>

      {/* The full transcript, with the coach's quoted spans and measured fillers
          marked in place — "see exactly what you said". Collapsed by default so
          the advice stays the page's headline. */}
      <Section title="What you said" count={review.transcript ? 1 : 0}>
        <details className="rounded-xl border border-total-navy/15 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-total-navy-dark">
            Read the transcript
          </summary>
          <div className="mt-2">
            <TranscriptView
              text={review.transcript}
              quotes={
                [
                  ...coaching.grammar.map((g) => ({ text: g.said, kind: "grammar" as const })),
                  ...coaching.word_choice.map((w) => ({ text: w.said, kind: "word" as const })),
                  ...coaching.pronunciation.map((p) => ({ text: p.word, kind: "pron" as const })),
                ] satisfies TranscriptQuote[]
              }
            />
          </div>
        </details>
      </Section>

      <div className="mt-auto pt-5">
        <PrimaryButton onClick={onDone}>Done</PrimaryButton>
      </div>
    </div>
  );
}

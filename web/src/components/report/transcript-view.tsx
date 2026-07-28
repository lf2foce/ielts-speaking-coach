"use client";

import { useMemo } from "react";

/** The transcript, colour-annotated — the "see exactly what you said" view.
 *
 * Two kinds of annotation:
 * - **fillers** (um, uh, like…) — highlighted with a soft amber background. The
 *   word list mirrors `api/app/services/text_features.py` FILLERS exactly, so
 *   what we highlight is what the measurement counted.
 * - **coaching quotes** — spans the coach actually cited (grammar / word choice /
 *   pronunciation), each with its OWN underline style so the kinds stay apart
 *   without relying on colour alone (colour-vision safety): grammar solid,
 *   word choice dashed, pronunciation wavy.
 *
 * Matching is best-effort: a quote that no longer matches the transcript exactly
 * is silently skipped — never a crash, never a wrong highlight.
 */

export type QuoteKind = "grammar" | "word" | "pron";

export interface TranscriptQuote {
  text: string;
  kind: QuoteKind;
}

// Mirror of api/app/services/text_features.py FILLERS — keep in step.
const FILLERS = [
  "um", "uh", "erm", "er", "ah", "hmm", "mmm",
  "like", "yeah", "okay", "so", "well", "actually", "basically",
];

const FILLER_RE = new RegExp(`\\b(${FILLERS.join("|")})\\b`, "gi");
// Non-global twin for boolean checks — .test() on a `g` regex is stateful.
const HAS_FILLER_RE = new RegExp(FILLER_RE.source, "i");

// Palette validated with the dataviz six-checks (light surface). The amber↔green
// CVD pair sits in the 6–8 band, which is legal precisely because each kind also
// has a distinct decoration (background / solid / dashed / wavy).
const QUOTE_STYLE: Record<QuoteKind, React.CSSProperties> = {
  grammar: {
    textDecorationLine: "underline",
    textDecorationStyle: "solid",
    textDecorationColor: "#dc2626",
    textDecorationThickness: 2,
    textUnderlineOffset: 3,
  },
  word: {
    textDecorationLine: "underline",
    textDecorationStyle: "dashed",
    textDecorationColor: "#2563eb",
    textDecorationThickness: 2,
    textUnderlineOffset: 3,
  },
  pron: {
    textDecorationLine: "underline",
    textDecorationStyle: "wavy",
    textDecorationColor: "#16a34a",
    textUnderlineOffset: 3,
  },
};

const FILLER_STYLE: React.CSSProperties = {
  backgroundColor: "rgba(217, 119, 6, 0.16)",
  borderRadius: 3,
  padding: "0 1px",
};

const KIND_LABELS: Record<QuoteKind, string> = {
  grammar: "Ngữ pháp · Grammar",
  word: "Dùng từ · Word choice",
  pron: "Phát âm · Pronunciation",
};

interface Range {
  start: number;
  end: number;
  kind: QuoteKind;
}

/** First case-insensitive occurrence of each quote, longest first so a short
 * quote can't sit inside a longer one's range; overlaps dropped. */
function quoteRanges(text: string, quotes: TranscriptQuote[]): Range[] {
  const lower = text.toLowerCase();
  const ranges: Range[] = [];
  const sorted = [...quotes]
    .filter((quote) => quote.text.trim().length > 1)
    .sort((a, b) => b.text.length - a.text.length);
  for (const quote of sorted) {
    const start = lower.indexOf(quote.text.trim().toLowerCase());
    if (start < 0) continue;
    const end = start + quote.text.trim().length;
    if (ranges.some((range) => start < range.end && end > range.start)) continue;
    ranges.push({ start, end, kind: quote.kind });
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** A plain text segment with fillers highlighted. */
function withFillers(segment: string, keyBase: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (const match of segment.matchAll(FILLER_RE)) {
    const index = match.index ?? 0;
    if (index > cursor) nodes.push(segment.slice(cursor, index));
    nodes.push(
      <mark key={`${keyBase}-${index}`} style={FILLER_STYLE} className="text-inherit">
        {match[0]}
      </mark>
    );
    cursor = index + match[0].length;
  }
  if (cursor < segment.length) nodes.push(segment.slice(cursor));
  return nodes;
}

export function TranscriptView({
  text,
  quotes = [],
}: {
  text: string;
  quotes?: TranscriptQuote[];
}) {
  const { nodes, kindsPresent, hasFillers } = useMemo(() => {
    const ranges = quoteRanges(text, quotes);
    const out: React.ReactNode[] = [];
    const kinds = new Set<QuoteKind>();
    let cursor = 0;
    ranges.forEach((range, i) => {
      if (range.start > cursor) out.push(...withFillers(text.slice(cursor, range.start), `f${i}`));
      kinds.add(range.kind);
      out.push(
        <span key={`q${i}`} style={QUOTE_STYLE[range.kind]}>
          {text.slice(range.start, range.end)}
        </span>
      );
      cursor = range.end;
    });
    if (cursor < text.length) out.push(...withFillers(text.slice(cursor), "tail"));
    return { nodes: out, kindsPresent: kinds, hasFillers: HAS_FILLER_RE.test(text) };
  }, [text, quotes]);

  return (
    <div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-total-navy-dark">{nodes}</p>
      {(hasFillers || kindsPresent.size > 0) && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-total-gray">
          {hasFillers && (
            <span>
              <mark style={FILLER_STYLE}>um</mark> Từ đệm · Fillers
            </span>
          )}
          {([...kindsPresent] as QuoteKind[]).map((kind) => (
            <span key={kind}>
              <span style={QUOTE_STYLE[kind]}>abc</span> {KIND_LABELS[kind]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

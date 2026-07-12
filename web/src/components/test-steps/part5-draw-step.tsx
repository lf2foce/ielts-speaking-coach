"use client";

import { useState } from "react";
import { PartHeader, PrimaryButton } from "@/components/total/shell";
import type { LuckyDrawCard } from "@/types/question-bank";

export function Part5DrawStep({
  card,
  onDrawn,
}: {
  card: LuckyDrawCard;
  onDrawn: () => void;
}) {
  const [drawn, setDrawn] = useState(false);

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader eyebrow="Part 5 · Lucky draw" />
      <h2 className="text-lg font-bold text-total-navy-dark">
        Last one. Draw a card — speak up to 2 minutes.
      </h2>

      <div className="flex flex-1 flex-col items-center justify-center gap-4">
        {!drawn ? (
          <button
            type="button"
            onClick={() => setDrawn(true)}
            className="relative flex h-32 w-24 items-center justify-center rounded-xl border-2 border-total-navy bg-white text-xs font-semibold text-total-navy shadow-sm transition hover:-translate-y-1"
          >
            <span className="absolute -right-2 -top-2 h-32 w-24 rounded-xl border border-total-navy/30 bg-white" />
            <span className="absolute -right-1 -top-1 h-32 w-24 rounded-xl border border-total-navy/50 bg-white" />
            <span className="relative">Draw</span>
          </button>
        ) : (
          <div className="w-full rounded-xl border border-total-gold bg-total-gold/10 p-4 text-sm">
            <p className="font-bold text-total-navy-dark">{card.label}</p>
            <ul className="mt-2 list-disc pl-4 text-xs text-total-gray">
              {card.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <PrimaryButton onClick={onDrawn} disabled={!drawn}>
        Start speaking
      </PrimaryButton>
    </div>
  );
}

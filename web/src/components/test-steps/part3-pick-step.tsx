"use client";

import { useState } from "react";
import { PartHeader, PrimaryButton } from "@/components/total/shell";
import type { CardTopic } from "@/types/question-bank";

export function Part3PickStep({
  cards,
  onPicked,
}: {
  cards: CardTopic[];
  onPicked: (card: CardTopic) => void;
}) {
  const [selected, setSelected] = useState<CardTopic | null>(null);

  return (
    <div className="flex flex-1 flex-col">
      <PartHeader eyebrow="Part 3 · Pick a card" />
      <h2 className="text-lg font-bold text-total-navy-dark">
        Pick one topic. 1 min to prepare, 1 min to talk.
      </h2>

      <div className="mt-5 grid grid-cols-2 gap-2">
        {cards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={() => setSelected(card)}
            className={`rounded-xl border p-3 text-left text-xs font-semibold transition ${
              selected?.label === card.label
                ? "border-total-navy bg-total-navy/10 text-total-navy"
                : "border-total-navy/15 text-total-navy-dark hover:border-total-navy/40"
            }`}
          >
            {card.label} {selected?.label === card.label && "✓"}
          </button>
        ))}
      </div>

      {selected && (
        <p className="mt-4 text-sm text-total-gray">Which do you prefer, and why?</p>
      )}

      <div className="mt-auto pt-4">
        <PrimaryButton onClick={() => selected && onPicked(selected)} disabled={!selected}>
          Start 1-min prep →
        </PrimaryButton>
      </div>
    </div>
  );
}

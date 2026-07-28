"use client";

/** The four-criterion band profile — a single-series horizontal bar chart.
 *
 * Form follows the dataviz method: comparing magnitudes across four named
 * criteria for ONE candidate is a bar chart, one hue (brand navy), no legend
 * (single series), direct value labels in ink — never text in the series color.
 * Marks: thin bars on a light track, 4px rounded data-end anchored to the zero
 * baseline (square left edge), native-title tooltip carrying the confidence.
 */

export interface BandRow {
  /** English criterion name — kept in English by design (spec §7). */
  label: string;
  /** Vietnamese gloss shown under the English name. */
  labelVi: string;
  band: number;
  /** Grader's self-reported confidence 0–1, surfaced in the tooltip. */
  confidence?: number;
}

export function BandProfile({ rows, max = 9 }: { rows: BandRow[]; max?: number }) {
  return (
    <div>
      <div className="space-y-3">
        {rows.map((row) => {
          const width = Math.max(0, Math.min(100, (row.band / max) * 100));
          const tooltip =
            `Band ${row.band}/${max}` +
            (row.confidence !== undefined
              ? ` · Độ tin cậy ${Math.round(row.confidence * 100)}%`
              : "");
          return (
            <div key={row.label} className="flex items-center gap-3" title={tooltip}>
              <div className="w-44 shrink-0">
                <p className="text-xs font-semibold leading-tight text-total-navy-dark">
                  {row.label}
                </p>
                <p className="text-[10px] text-total-gray">{row.labelVi}</p>
              </div>
              <div className="relative h-3 flex-1 rounded-full bg-total-navy/8">
                <div
                  className="absolute inset-y-0 left-0 bg-total-navy"
                  style={{ width: `${width}%`, borderRadius: "0 4px 4px 0" }}
                />
              </div>
              <p className="w-8 shrink-0 text-right text-sm font-bold tabular-nums text-total-navy-dark">
                {row.band}
              </p>
            </div>
          );
        })}
      </div>
      {/* Recessive scale line: endpoints only — the value labels carry exactness. */}
      <div className="mt-1.5 flex items-center gap-3 text-[10px] text-total-gray/70">
        <div className="w-44 shrink-0" />
        <div className="flex flex-1 justify-between">
          <span>0</span>
          <span>{max}</span>
        </div>
        <div className="w-8 shrink-0" />
      </div>
    </div>
  );
}

export function MicOrb({
  recording,
  progress,
}: {
  recording: boolean;
  /** 0-1, draws a progress ring around the orb when provided. */
  progress?: number;
}) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashoffset = progress !== undefined ? circumference * (1 - progress) : circumference;

  return (
    <div className="relative flex h-28 w-28 items-center justify-center">
      {progress !== undefined && (
        <svg className="absolute inset-0 -rotate-90" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={radius} fill="none" stroke="#00339922" strokeWidth="4" />
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            stroke={recording ? "#cc3333" : "#003399"}
            strokeWidth="4"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashoffset}
            className="transition-[stroke-dashoffset] duration-200 ease-linear"
          />
        </svg>
      )}
      <div
        className={`flex h-16 w-16 items-center justify-center rounded-full border-2 ${
          recording ? "border-red-500 bg-red-50" : "border-total-navy bg-total-navy/5"
        }`}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke={recording ? "#cc3333" : "#003399"}
          strokeWidth="2"
        >
          <rect x="9" y="2" width="6" height="12" rx="3" />
          <path d="M5 10a7 7 0 0 0 14 0" strokeLinecap="round" />
          <path d="M12 19v3" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
}

export function VuBars({ active }: { active: boolean }) {
  return (
    <div className="mt-3 flex items-end justify-center gap-1" aria-hidden>
      {[6, 12, 18, 12, 6].map((h, i) => (
        <span
          key={i}
          className="w-1 rounded-full bg-total-navy"
          style={{
            height: active ? `${h}px` : "4px",
            opacity: active ? 1 : 0.25,
            transition: "height 200ms ease, opacity 200ms ease",
            animation: active ? `total-vu 900ms ease-in-out ${i * 90}ms infinite` : undefined,
          }}
        />
      ))}
      <style>{`
        @keyframes total-vu {
          0%, 100% { transform: scaleY(0.6); }
          50% { transform: scaleY(1.2); }
        }
      `}</style>
    </div>
  );
}

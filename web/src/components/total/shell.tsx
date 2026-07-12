export function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-sm flex-col rounded-3xl bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_12px_32px_rgba(0,51,153,0.08)] min-h-[600px]">
        {children}
      </div>
    </div>
  );
}

export function Logo() {
  return (
    <div className="mb-6 text-center">
      <span className="text-2xl font-extrabold tracking-[0.15em] text-total-navy">TOTAL</span>
    </div>
  );
}

export function PartHeader({
  eyebrow,
  title,
  progress,
}: {
  eyebrow: string;
  title?: string;
  progress?: number;
}) {
  return (
    <div className="mb-5">
      <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-total-gray">
        <span>{eyebrow}</span>
      </div>
      {progress !== undefined && (
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-total-navy/10">
          <div
            className="h-full rounded-full bg-total-navy transition-all duration-300"
            style={{ width: `${progress * 100}%` }}
          />
        </div>
      )}
      {title && <h1 className="mt-4 text-xl font-bold leading-snug text-total-navy-dark">{title}</h1>}
    </div>
  );
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  type = "button",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className="w-full rounded-xl bg-total-navy px-4 py-3 text-sm font-semibold text-white transition hover:bg-total-navy-dark disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function SecondaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="w-full rounded-xl border border-total-navy/20 px-4 py-3 text-sm font-semibold text-total-navy transition hover:bg-total-navy/5 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

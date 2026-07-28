"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { TenantSwitcher } from "@/components/total/tenant-switcher";
import { NotAReviewerError, fetchDashboard, type DashboardStats } from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const MODE_LABEL = { placement: "Placement", practice: "Practice", writing: "Writing" };

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-total-navy/15 p-3 text-center">
      <p className="text-2xl font-extrabold tabular-nums text-total-navy-dark">{value}</p>
      <p className="text-[11px] text-total-gray">{label}</p>
    </div>
  );
}

/** A labelled distribution as plain CSS bars — no chart library, same look as the
 * rest of the app. Bars scale against the biggest bucket so shape reads at a
 * glance even when counts are small. */
function Bars({ title, data }: { title: string; data: [string, number][] }) {
  if (data.length === 0) return null;
  const max = Math.max(...data.map(([, n]) => n));
  return (
    <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
      <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">{title}</p>
      <div className="space-y-1.5">
        {data.map(([label, count]) => (
          <div key={label} className="flex items-center gap-2 text-xs">
            <span className="w-16 shrink-0 text-total-gray">{label}</span>
            <div className="h-3 flex-1 rounded-full bg-total-navy/5">
              <div
                className="h-3 rounded-full bg-total-navy"
                style={{ width: `${(count / max) * 100}%` }}
              />
            </div>
            <span className="w-5 shrink-0 text-right font-semibold tabular-nums text-total-navy-dark">
              {count}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [notStaff, setNotStaff] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    getAuthHeaders()
      .then((h) => fetchDashboard(h))
      .then(setStats)
      .catch((err) => {
        if (err instanceof NotAReviewerError) setNotStaff(true);
        else setError(err instanceof Error ? err.message : String(err));
      });
  }, [isLoaded, isSignedIn, getAuthHeaders]);

  if (isLoaded && !isSignedIn) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">
            Centre dashboard
          </h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            The whole-centre picture is for teachers and managers. Sign in to see it.
          </p>
          <div className="mt-auto flex flex-col gap-2 pt-6">
            <SignInButton mode="modal">
              <PrimaryButton>Sign in</PrimaryButton>
            </SignInButton>
            <Link
              href="/"
              className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to start
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  if (notStaff) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Staff only</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            This account isn&apos;t set up as a teacher or manager. Ask your centre for access.
          </p>
          <div className="mt-auto pt-6">
            <Link
              href="/"
              className="block rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
            >
              Back to start
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="flex flex-1 flex-col overflow-y-auto">
        <Logo />
        <TenantSwitcher />
        <h1 className="text-xl font-bold text-total-navy-dark">Centre dashboard</h1>

        {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}

        {!stats && !error && (
          <div className="flex flex-1 items-center justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
          </div>
        )}

        {stats && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Stat label="Placement tests" value={stats.totals.placements} />
              <Stat label="Practices" value={stats.totals.practices} />
              <Stat label="Writings" value={stats.totals.writings} />
              <Stat label="Students" value={stats.totals.students} />
              <Stat label="Last 7 days" value={stats.totals.last_7_days} />
              <Link
                href="/review"
                className="rounded-2xl border border-total-gold bg-total-gold/10 p-3 text-center transition hover:bg-total-gold/20"
              >
                <p className="text-2xl font-extrabold tabular-nums text-total-navy-dark">
                  {stats.totals.pending_review}
                </p>
                <p className="text-[11px] font-semibold text-total-navy-dark">Pending review →</p>
              </Link>
            </div>

            <Bars
              title="Speaking levels"
              data={Object.entries(stats.speaking_levels).sort(([a], [b]) => a.localeCompare(b))}
            />
            <Bars
              title="Writing bands"
              data={Object.entries(stats.writing_bands).sort(
                ([a], [b]) => Number(a) - Number(b)
              )}
            />

            {stats.weaknesses.length > 0 && (
              <div className="mt-3 rounded-2xl bg-total-navy/5 p-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
                  Common weaknesses
                </p>
                <ul className="space-y-1 text-xs text-total-navy-dark">
                  {stats.weaknesses.map((w) => (
                    <li key={w.criterion} className="flex justify-between">
                      <span>{w.criterion}</span>
                      <span className="font-semibold tabular-nums">{w.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <Bars title="Activity by week" data={stats.weekly.map((w) => [w.week, w.count])} />

            {stats.recent.length > 0 && (
              <div className="mt-3 rounded-2xl border border-total-navy/15 p-3">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-total-gray">
                  Recent
                </p>
                <ul className="space-y-1.5 text-xs">
                  {stats.recent.map((r) => (
                    <li key={r.session_id} className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-total-navy-dark">
                        <span className="font-semibold">{MODE_LABEL[r.mode]}</span>
                        {r.name ? ` · ${r.name}` : ""} — {r.outcome}
                        {r.held && (
                          <span className="ml-1 rounded-full bg-total-gold/15 px-1.5 py-0.5 text-[10px] font-semibold">
                            held
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-total-gray">{formatDate(r.created_at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        <div className="mt-4 flex flex-col gap-2 pt-2">
          <div className="flex justify-center gap-4 text-xs font-semibold text-total-gray">
            <Link href="/review" className="underline-offset-2 hover:underline">
              Review queue
            </Link>
            <Link href="/manage" className="underline-offset-2 hover:underline">
              Manage team
            </Link>
          </div>
          <Link
            href="/"
            className="block rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
          >
            Back to start
          </Link>
        </div>
      </div>
    </Shell>
  );
}

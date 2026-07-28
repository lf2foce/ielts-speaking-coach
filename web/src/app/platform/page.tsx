"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import {
  createCentre,
  fetchCentres,
  fetchMe,
  type Centre,
  type Me,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

/** The platform operator's view: every centre, and onboarding a new one.
 *
 * Gated by the allowlist (/me → is_platform_admin), which is a config fact about
 * the SaaS operator — not a role at any centre. Creating a centre creates the
 * tenant AND an owner invite in one call; the named owner becomes the centre's
 * owner the first time they sign in with that email.
 */
export default function PlatformPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  const [me, setMe] = useState<Me | null>(null);
  const [centres, setCentres] = useState<Centre[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const load = useCallback(() => {
    getAuthHeaders()
      .then(async (headers) => {
        // /me first: the permission fetch is independent of the data fetch, so a
        // data error can never masquerade as "not an operator".
        const who = await fetchMe(headers);
        setMe(who);
        if (who.is_platform_admin) setCentres(await fetchCentres(headers));
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    load();
  }, [isLoaded, isSignedIn, load]);

  const submit = async () => {
    if (!name.trim() || !ownerEmail.trim() || creating) return;
    setCreating(true);
    setError(null);
    setCreated(null);
    try {
      const result = await createCentre(name.trim(), ownerEmail.trim(), await getAuthHeaders());
      setCreated(
        `Created "${name.trim()}". ${result.owner_email} becomes its owner on first sign-in.`
      );
      setName("");
      setOwnerEmail("");
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  if (isLoaded && !isSignedIn) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Platform</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            Sign in with the platform operator account.
          </p>
          <div className="mt-auto pt-6">
            <SignInButton mode="modal">
              <PrimaryButton>Sign in</PrimaryButton>
            </SignInButton>
          </div>
        </div>
      </Shell>
    );
  }

  // No verdict from /me yet (loading, or it failed) → never show the operator
  // UI. The gate must fail closed on "don't know", not fall through.
  if (isLoaded && isSignedIn && !me) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          {error ? (
            <p className="mt-4 text-center text-sm font-semibold text-red-600">{error}</p>
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
            </div>
          )}
        </div>
      </Shell>
    );
  }

  if (me && !me.is_platform_admin) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">
            Operators only
          </h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            This account isn&apos;t on the platform operator allowlist.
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
      <div className="flex flex-1 flex-col">
        <Logo />
        <h1 className="text-xl font-bold text-total-navy-dark">Centres</h1>
        <p className="mt-1 text-sm text-total-gray">
          Every centre on the platform. Onboard a new one with its owner&apos;s email.
        </p>

        {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}
        {created && <p className="mt-3 text-sm font-semibold text-emerald-700">{created}</p>}

        <div className="mt-4 rounded-2xl border border-total-navy/15 p-3">
          <p className="text-xs font-bold uppercase tracking-wide text-total-gray">New centre</p>
          <div className="mt-2 flex flex-col gap-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Centre name"
              className="rounded-lg border border-total-navy/20 px-2.5 py-1.5 text-sm text-total-navy-dark placeholder:text-total-gray/60"
            />
            <input
              type="email"
              value={ownerEmail}
              onChange={(event) => setOwnerEmail(event.target.value)}
              placeholder="owner@centre.vn"
              className="rounded-lg border border-total-navy/20 px-2.5 py-1.5 text-sm text-total-navy-dark placeholder:text-total-gray/60"
            />
            <button
              type="button"
              disabled={creating || !name.trim() || !ownerEmail.trim()}
              onClick={() => void submit()}
              className="rounded-lg bg-total-navy px-3 py-2 text-xs font-semibold text-white transition hover:bg-total-navy-dark disabled:opacity-40"
            >
              {creating ? "Creating…" : "Create centre + owner invite"}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-1 flex-col gap-2 overflow-y-auto">
          {centres?.map((centre) => (
            <div
              key={centre.tenant_id}
              className="flex items-center justify-between gap-2 rounded-xl border border-total-navy/15 p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-total-navy-dark">{centre.name}</p>
                <p className="text-[11px] text-total-gray">
                  {centre.members} member{centre.members === 1 ? "" : "s"}
                  {centre.open_invites > 0 &&
                    ` · ${centre.open_invites} open invite${centre.open_invites === 1 ? "" : "s"}`}
                  {centre.kind === "personal" && " · personal"}
                </p>
              </div>
            </div>
          ))}
          {me?.is_platform_admin && !centres && (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
            </div>
          )}
        </div>

        <Link
          href="/"
          className="pt-4 text-center text-xs font-semibold text-total-gray underline-offset-2 hover:underline"
        >
          Back to start
        </Link>
      </div>
    </Shell>
  );
}

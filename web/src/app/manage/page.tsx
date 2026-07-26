"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth, useUser } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import {
  NotAManagerError,
  fetchMembers,
  setMemberRole,
  type Member,
  type MemberRole,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

const ROLES: MemberRole[] = ["student", "teacher", "manager"];

/** The three roles as a segmented control. Disabled for the manager's own row
 * (you can't change your own role) and while a change is in flight. */
function RolePicker({
  value,
  disabled,
  onPick,
}: {
  value: MemberRole;
  disabled: boolean;
  onPick: (role: MemberRole) => void;
}) {
  return (
    <div className="flex gap-1">
      {ROLES.map((role) => (
        <button
          key={role}
          type="button"
          disabled={disabled || role === value}
          onClick={() => onPick(role)}
          className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold capitalize transition disabled:cursor-default ${
            role === value
              ? "border-total-navy bg-total-navy text-white"
              : "border-total-navy/25 text-total-navy enabled:hover:bg-total-navy/5 disabled:opacity-40"
          }`}
        >
          {role}
        </button>
      ))}
    </div>
  );
}

export default function ManagePage() {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const getAuthHeaders = useAuthHeaders();

  const [members, setMembers] = useState<Member[] | null>(null);
  const [notManager, setNotManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    getAuthHeaders()
      .then((h) => fetchMembers(h))
      .then((m) => {
        setMembers(m);
        setNotManager(false);
        setError(null);
      })
      .catch((err) => {
        if (err instanceof NotAManagerError) setNotManager(true);
        else setError(err instanceof Error ? err.message : String(err));
      });
  }, [getAuthHeaders]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    load();
  }, [isLoaded, isSignedIn, load]);

  const changeRole = async (member: Member, role: MemberRole) => {
    setBusy(member.principal_id);
    setError(null);
    try {
      await setMemberRole(member.principal_id, role, await getAuthHeaders());
      setMembers(
        (prev) =>
          prev?.map((m) => (m.principal_id === member.principal_id ? { ...m, role } : m)) ?? null
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  if (isLoaded && !isSignedIn) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Manage team</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            Sign in with a manager account to set who can review results.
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

  if (notManager) {
    return (
      <Shell>
        <div className="flex flex-1 flex-col">
          <Logo />
          <h1 className="mt-4 text-center text-xl font-bold text-total-navy-dark">Managers only</h1>
          <p className="mt-2 text-center text-sm text-total-gray">
            This account can&apos;t manage the team. Ask a manager at your centre for access.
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
        <h1 className="text-xl font-bold text-total-navy-dark">Manage team</h1>
        <p className="mt-1 text-sm text-total-gray">
          Set each person&apos;s role. Teachers and managers can review held results.
        </p>

        {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}

        <div className="mt-5 flex flex-1 flex-col gap-2 overflow-y-auto">
          {members && members.length === 0 && (
            <p className="text-sm text-total-gray">
              No members yet. People appear here once they sign in.
            </p>
          )}
          {members?.map((member) => {
            const isYou = member.clerk_user_id === user?.id;
            return (
              <div
                key={member.principal_id}
                className="rounded-xl border border-total-navy/15 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold text-total-navy-dark">
                    {member.email ?? "Unknown"}
                    {isYou && <span className="ml-1 text-xs font-normal text-total-gray">(you)</span>}
                  </span>
                  {busy === member.principal_id && (
                    <span className="text-[11px] text-total-gray">saving…</span>
                  )}
                </div>
                <div className="mt-2">
                  <RolePicker
                    value={member.role}
                    disabled={isYou || busy === member.principal_id}
                    onPick={(role) => changeRole(member, role)}
                  />
                </div>
              </div>
            );
          })}
          {!members && !notManager && (
            <div className="flex flex-1 items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-total-navy/20 border-t-total-navy" />
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2 pt-2">
          <div className="flex justify-center gap-4 text-xs font-semibold text-total-gray">
            <Link href="/dashboard" className="underline-offset-2 hover:underline">
              Dashboard
            </Link>
            <Link href="/review" className="underline-offset-2 hover:underline">
              Review queue
            </Link>
          </div>
          <Link
            href="/"
            className="pt-1 text-center text-xs font-semibold text-total-gray underline-offset-2 hover:underline"
          >
            Back to start
          </Link>
        </div>
      </div>
    </Shell>
  );
}

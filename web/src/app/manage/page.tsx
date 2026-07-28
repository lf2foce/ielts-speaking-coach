"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SignInButton, useAuth, useUser } from "@clerk/nextjs";
import { Logo, PrimaryButton, Shell } from "@/components/total/shell";
import { TenantSwitcher } from "@/components/total/tenant-switcher";
import {
  NotAManagerError,
  createInvite,
  fetchInvites,
  fetchMembers,
  revokeInvite,
  setMemberRole,
  type Invite,
  type Member,
  type MemberRole,
} from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";

/** The roles a manager can hand out in-app. 'owner' is deliberately not here —
 * ownership comes from centre provisioning, never a casual role edit. */
const ROLES: MemberRole[] = ["student", "teacher", "manager"];

/** The assignable roles as a segmented control. Disabled for the manager's own
 * row (you can't change your own role) and while a change is in flight. An
 * owner's row shows a badge instead — the API refuses to let anyone below them
 * touch it, so the UI doesn't offer it.  */
function RolePicker({
  value,
  disabled,
  onPick,
}: {
  value: MemberRole;
  disabled: boolean;
  onPick: (role: MemberRole) => void;
}) {
  if (value === "owner") {
    return (
      <span className="inline-block rounded-full border border-total-navy bg-total-navy px-2.5 py-1 text-[11px] font-semibold capitalize text-white">
        owner
      </span>
    );
  }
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

/** Invite someone by email; they join with that role the first time they sign
 * in. Lists the invites still waiting, each revocable. */
function InviteSection({
  invites,
  onInvite,
  onRevoke,
  error,
}: {
  invites: Invite[] | null;
  onInvite: (email: string, role: MemberRole) => Promise<void>;
  onRevoke: (inviteId: string) => Promise<void>;
  error: string | null;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MemberRole>("teacher");
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!email.trim() || sending) return;
    setSending(true);
    try {
      await onInvite(email.trim(), role);
      setEmail("");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-5 rounded-2xl border border-total-navy/15 p-3">
      <p className="text-xs font-bold uppercase tracking-wide text-total-gray">Invite someone</p>
      <div className="mt-2 flex gap-2">
        <input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void submit();
          }}
          placeholder="teacher@centre.vn"
          className="min-w-0 flex-1 rounded-lg border border-total-navy/20 px-2.5 py-1.5 text-sm text-total-navy-dark placeholder:text-total-gray/60"
        />
        <select
          value={role}
          onChange={(event) => setRole(event.target.value as MemberRole)}
          className="rounded-lg border border-total-navy/20 bg-white px-2 py-1.5 text-xs font-semibold capitalize text-total-navy"
        >
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={sending || !email.trim()}
          onClick={() => void submit()}
          className="rounded-lg bg-total-navy px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-total-navy-dark disabled:opacity-40"
        >
          Invite
        </button>
      </div>
      {error && <p className="mt-2 text-xs font-semibold text-red-600">{error}</p>}
      <p className="mt-2 text-[11px] leading-snug text-total-gray">
        They join with this role the first time they sign in with that email.
      </p>
      {invites && invites.length > 0 && (
        <div className="mt-3 space-y-1.5">
          {invites.map((invite) => (
            <div
              key={invite.invite_id}
              className="flex items-center justify-between gap-2 rounded-lg bg-total-navy/5 px-2.5 py-1.5 text-xs"
            >
              <span className="truncate font-semibold text-total-navy-dark">{invite.email}</span>
              <span className="shrink-0 capitalize text-total-gray">{invite.role}</span>
              <button
                type="button"
                onClick={() => void onRevoke(invite.invite_id)}
                className="shrink-0 font-semibold text-red-600 underline-offset-2 hover:underline"
              >
                revoke
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ManagePage() {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const getAuthHeaders = useAuthHeaders();

  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [notManager, setNotManager] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    getAuthHeaders()
      .then((h) => Promise.all([fetchMembers(h), fetchInvites(h)]))
      .then(([m, i]) => {
        setMembers(m);
        setInvites(i);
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

  const invite = async (email: string, role: MemberRole) => {
    setInviteError(null);
    try {
      await createInvite(email, role, await getAuthHeaders());
      load();
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : String(err));
    }
  };

  const revoke = async (inviteId: string) => {
    setInviteError(null);
    try {
      await revokeInvite(inviteId, await getAuthHeaders());
      setInvites((prev) => prev?.filter((i) => i.invite_id !== inviteId) ?? null);
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : String(err));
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
        <TenantSwitcher />
        <h1 className="text-xl font-bold text-total-navy-dark">Manage team</h1>
        <p className="mt-1 text-sm text-total-gray">
          Set each person&apos;s role. Teachers and managers can review held results.
        </p>

        {error && <p className="mt-3 text-sm font-semibold text-red-600">{error}</p>}

        <InviteSection invites={invites} onInvite={invite} onRevoke={revoke} error={inviteError} />

        <p className="mt-5 text-xs font-bold uppercase tracking-wide text-total-gray">Members</p>
        <div className="mt-2 flex flex-1 flex-col gap-2 overflow-y-auto">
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

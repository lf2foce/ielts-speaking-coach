"use client";

import { useState } from "react";
import Link from "next/link";
import { SignInButton, UserButton, useUser } from "@clerk/nextjs";
import { Logo, PrimaryButton } from "@/components/total/shell";

export interface CandidateInfo {
  fullName: string;
  email: string;
  program: "Senior English" | "SIMPLE IELTS";
  location: "At center" | "At home";
}

function Toggle<T extends string>({
  options,
  value,
  onChange,
}: {
  options: T[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex gap-2">
      {options.map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          className={`flex-1 rounded-full border px-3 py-2 text-xs font-semibold transition ${
            value === opt
              ? "border-total-navy bg-total-navy text-white"
              : "border-total-navy/25 text-total-navy"
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

export function WelcomeStep({ onBegin }: { onBegin: (info: CandidateInfo) => void }) {
  const { isLoaded, isSignedIn, user } = useUser();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [program, setProgram] = useState<CandidateInfo["program"]>("Senior English");
  const [location, setLocation] = useState<CandidateInfo["location"]>("At center");

  // Prefill from the signed-in account, once — but never clobber what they're
  // typing. Clerk's user loads after mount, so this can't be an initial value;
  // adjusting state during render (guarded so it runs once per user) is React's
  // recommended alternative to a setState-in-effect for exactly this case.
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null);
  if (isSignedIn && user && prefilledFor !== user.id) {
    setPrefilledFor(user.id);
    if (!fullName && user.fullName) setFullName(user.fullName);
    if (!email && user.primaryEmailAddress) setEmail(user.primaryEmailAddress.emailAddress);
  }

  const canBegin = fullName.trim().length > 0 && email.trim().length > 0;

  return (
    <div className="flex flex-1 flex-col">
      <Logo />
      <p className="text-center text-[11px] font-bold uppercase tracking-wider text-total-gold">
        Speaking placement · 5 parts · ~12 min
      </p>
      <h1 className="mt-3 text-center text-2xl font-bold text-total-navy-dark">
        Start with a conversation
      </h1>
      <p className="mt-2 text-center text-sm text-total-gray">
        Five short parts. Some you answer, one you ask, two are cards you pick.
      </p>

      {/* Auth is optional: signing in makes results portable across devices, but
          the test itself runs fine as a guest. */}
      <div className="mt-3 flex min-h-6 items-center justify-center gap-2 text-xs text-total-gray">
        {!isLoaded ? null : isSignedIn ? (
          <>
            <span>Signed in{user?.firstName ? ` as ${user.firstName}` : ""}</span>
            <UserButton />
          </>
        ) : (
          <SignInButton mode="modal">
            <button
              type="button"
              className="font-semibold text-total-navy underline-offset-2 hover:underline"
            >
              Sign in to save your results
            </button>
          </SignInButton>
        )}
      </div>

      <form
        className="mt-6 flex flex-1 flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (canBegin) onBegin({ fullName, email, program, location });
        }}
      >
        <input
          className="rounded-xl border border-total-navy/20 px-4 py-3 text-sm outline-none focus:border-total-navy"
          placeholder="Full name"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
        />
        <input
          className="rounded-xl border border-total-navy/20 px-4 py-3 text-sm outline-none focus:border-total-navy"
          placeholder="Email (results go here)"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Toggle options={["Senior English", "SIMPLE IELTS"]} value={program} onChange={setProgram} />
        <Toggle options={["At center", "At home"]} value={location} onChange={setLocation} />

        <div className="mt-auto flex flex-col gap-2 pt-4">
          <PrimaryButton type="submit" disabled={!canBegin}>
            Begin →
          </PrimaryButton>
          {/* The other door. Practice needs no name, no email and no form — it
              places nobody — so it bypasses all of this rather than sitting
              behind it. */}
          <Link
            href="/practice"
            className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
          >
            Just practise talking — not scored
          </Link>
          <Link
            href="/write"
            className="rounded-xl border border-total-navy/20 px-4 py-3 text-center text-sm font-semibold text-total-navy transition hover:bg-total-navy/5"
          >
            Grade a piece of writing
          </Link>
          <Link
            href="/history"
            className="pt-1 text-center text-xs font-semibold text-total-gray underline-offset-2 hover:underline"
          >
            View my past results
          </Link>
          {/* The teacher door — low-key, since most people here are candidates.
              /review gates itself: non-teachers are told they aren't reviewers. */}
          <Link
            href="/review"
            className="text-center text-[11px] text-total-gray/70 underline-offset-2 hover:underline"
          >
            Teacher? Review held results
          </Link>
        </div>
      </form>
    </div>
  );
}

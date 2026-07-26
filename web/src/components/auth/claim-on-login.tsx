"use client";

import { useEffect, useRef } from "react";
import { useAuth } from "@clerk/nextjs";
import { claimGuestSessions } from "@/lib/api";
import { clearGuestId, peekGuestId } from "@/lib/principal";

/** Mounted once in the root layout. When a guest signs in, it moves the sessions
 * they did as a guest into their new account (POST /claim) and then forgets the
 * guest id — the "try it, then sign in and keep what you did" merge.
 *
 * Renders nothing. Runs at most once per successful claim; on failure it re-arms
 * so the next mount (or auth refresh) tries again rather than silently losing the
 * guest's history. */
export function ClaimOnLogin() {
  const { isSignedIn, getToken } = useAuth();
  const done = useRef(false);

  useEffect(() => {
    if (!isSignedIn || done.current) return;

    const guestId = peekGuestId();
    if (!guestId) {
      done.current = true; // nothing to merge — a fresh account, not an upgraded guest
      return;
    }

    done.current = true;
    (async () => {
      const token = await getToken();
      if (!token) throw new Error("no token");
      await claimGuestSessions(guestId, { Authorization: `Bearer ${token}` });
      clearGuestId();
    })().catch(() => {
      done.current = false; // let a later render retry
    });
  }, [isSignedIn, getToken]);

  return null;
}

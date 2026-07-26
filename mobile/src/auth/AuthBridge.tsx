import { useAuth, useUser } from "@clerk/expo";
import { useEffect, useRef } from "react";

import { claimGuestSessions } from "../api/total";
import { clearGuestId, loadGuestId, peekGuestId } from "../lib/principal";
import { setAccessTokenProvider, setUserEmail } from "./auth-token";

/** Wires Clerk into the plain-module world, and merges a guest's work into their
 * account the moment they sign in. Renders nothing.
 *
 * Two jobs the web splits between `useAuthHeaders` and `<ClaimOnLogin/>`:
 *
 * 1. Hand `getToken` and the display email to `auth-token.ts`, so anything can
 *    identify itself without being a component.
 * 2. On sign-in, move the sessions done as a guest into the new account
 *    (POST /claim) and forget the guest id — the "try it, then sign in and keep
 *    what you did" merge.
 */
export function AuthBridge() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  const claimed = useRef(false);

  useEffect(() => {
    setAccessTokenProvider((opts) => getToken(opts));
  }, [getToken]);

  useEffect(() => {
    setUserEmail(user?.primaryEmailAddress?.emailAddress ?? null);
  }, [user]);

  // Read the stored guest id into memory before anything needs it. Without this
  // the first request would mint a NEW guest id rather than finding the one this
  // device already has, and the user's history would appear to vanish.
  useEffect(() => {
    void loadGuestId();
  }, []);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || claimed.current) return;

    void (async () => {
      // Make sure the stored id has been read before deciding there's nothing to
      // merge — the alternative is silently dropping a guest's history because
      // SecureStore hadn't answered yet.
      await loadGuestId();
      const guestId = peekGuestId();
      if (!guestId) {
        claimed.current = true; // a fresh account, not an upgraded guest
        return;
      }

      claimed.current = true;
      try {
        await claimGuestSessions(guestId);
        await clearGuestId();
      } catch {
        claimed.current = false; // let a later render retry
      }
    })();
  }, [isLoaded, isSignedIn]);

  return null;
}

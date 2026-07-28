"use client";

import { useCallback } from "react";
import { useAuth, useUser } from "@clerk/nextjs";
import { getGuestId } from "@/lib/principal";
import { getActiveTenantId } from "@/lib/tenant";

/** The headers that identify the caller to the API:
 *
 * - signed in → `Authorization: Bearer <clerk token>` (+ `X-User-Email`, a display
 *   label for the manager screen — never identity, which is the token's `sub`;
 *   + `X-Tenant-Id`, the active centre when one is chosen — the API only honours
 *   it for centres the caller actually belongs to)
 * - guest     → `X-Guest-Id: guest_<uuid>`
 *
 * Returned as an async getter, not a value, because the Clerk session token is
 * short-lived (~60s) and must be fetched fresh right before each request — Clerk
 * refreshes it under the hood, so calling getToken() per call is the supported way.
 */
export function useAuthHeaders(): () => Promise<Record<string, string>> {
  const { isSignedIn, getToken } = useAuth();
  const { user } = useUser();
  return useCallback(async (): Promise<Record<string, string>> => {
    if (isSignedIn) {
      const token = await getToken();
      if (token) {
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
        const email = user?.primaryEmailAddress?.emailAddress;
        if (email) headers["X-User-Email"] = email;
        const tenantId = getActiveTenantId();
        if (tenantId) headers["X-Tenant-Id"] = tenantId;
        return headers;
      }
    }
    return { "X-Guest-Id": getGuestId() };
  }, [isSignedIn, getToken, user]);
}

"use client";

import { useCallback } from "react";
import { useAuth } from "@clerk/nextjs";
import { getGuestId } from "@/lib/principal";

/** The headers that identify the caller to the API:
 *
 * - signed in → `Authorization: Bearer <clerk token>`
 * - guest     → `X-Guest-Id: guest_<uuid>`
 *
 * Returned as an async getter, not a value, because the Clerk session token is
 * short-lived (~60s) and must be fetched fresh right before each request — Clerk
 * refreshes it under the hood, so calling getToken() per call is the supported way.
 */
export function useAuthHeaders(): () => Promise<Record<string, string>> {
  const { isSignedIn, getToken } = useAuth();
  return useCallback(async (): Promise<Record<string, string>> => {
    if (isSignedIn) {
      const token = await getToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
    return { "X-Guest-Id": getGuestId() };
  }, [isSignedIn, getToken]);
}

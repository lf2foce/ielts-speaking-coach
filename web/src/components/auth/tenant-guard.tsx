"use client";

import { useEffect } from "react";
import { useAuth } from "@clerk/nextjs";
import { fetchMe, NotAMemberError } from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";
import { getActiveTenantId, setActiveTenantId } from "@/lib/tenant";

/** Invisible, mounted in the root layout (like ClaimOnLogin): heals a stale
 * stored centre choice. If the user was removed from their chosen centre, every
 * API call on this device would 403 (the API fails closed on X-Tenant-Id) — so
 * when a choice is stored, verify it against /me once per load and clear it if
 * it no longer holds. Does nothing at all when no centre is stored, which is
 * almost everyone. */
export function TenantGuard() {
  const { isLoaded, isSignedIn } = useAuth();
  const getAuthHeaders = useAuthHeaders();

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !getActiveTenantId()) return;
    getAuthHeaders()
      .then((headers) => fetchMe(headers))
      .catch((err) => {
        if (err instanceof NotAMemberError) {
          setActiveTenantId(null);
          window.location.reload();
        }
        // Network or other errors: leave the choice alone — never churn on a blip.
      });
  }, [isLoaded, isSignedIn, getAuthHeaders]);

  return null;
}

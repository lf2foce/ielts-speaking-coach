"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@clerk/nextjs";
import { fetchMe, NotAMemberError, type Me } from "@/lib/api";
import { useAuthHeaders } from "@/lib/auth-headers";
import { setActiveTenantId } from "@/lib/tenant";

/** The centre picker, shown only to people who belong to MORE than one centre —
 * a single-centre user (almost everyone) never sees it. Picking a centre stores
 * it (auth-headers sends it as X-Tenant-Id) and reloads, so every page refetches
 * as that centre.
 *
 * Self-healing: if the stored centre isn't ours any more (removed, stale
 * localStorage), /me answers 403 — clear the choice and reload rather than
 * leaving every page on this device broken.
 */
export function TenantSwitcher() {
  const { isLoaded, isSignedIn } = useAuth();
  const getAuthHeaders = useAuthHeaders();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    getAuthHeaders()
      .then((h) => fetchMe(h))
      .then(setMe)
      .catch((err) => {
        if (err instanceof NotAMemberError) {
          setActiveTenantId(null);
          window.location.reload();
        }
        // Anything else: the switcher just doesn't render — never block the page.
      });
  }, [isLoaded, isSignedIn, getAuthHeaders]);

  if (!me || me.memberships.length < 2) return null;

  return (
    <label className="mb-3 flex items-center justify-center gap-2 text-xs text-total-gray">
      <span className="font-semibold uppercase tracking-wide">Centre</span>
      <select
        value={me.tenant.tenant_id}
        onChange={(event) => {
          setActiveTenantId(event.target.value);
          window.location.reload();
        }}
        className="rounded-lg border border-total-navy/20 bg-white px-2 py-1 text-xs font-semibold text-total-navy"
      >
        {me.memberships.map((membership) => (
          <option key={membership.tenant_id} value={membership.tenant_id}>
            {membership.name ?? membership.tenant_id.slice(0, 8)}
            {membership.role ? ` — ${membership.role}` : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

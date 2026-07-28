/** The active centre (tenant) the signed-in user is acting in.
 *
 * Stored in localStorage and sent as `X-Tenant-Id` on every API call. Absent →
 * the API falls back to the user's first membership, so nothing breaks before a
 * choice is made (or for the mobile app, which never sends the header). The API
 * fails CLOSED on a tenant the caller doesn't belong to — a stale stored choice
 * (e.g. removed from a centre) surfaces as a 403 that `TenantSwitcher` heals by
 * clearing the choice and reloading.
 */

const KEY = "total_active_tenant";

export function getActiveTenantId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(KEY);
}

export function setActiveTenantId(tenantId: string | null): void {
  if (typeof window === "undefined") return;
  if (tenantId) window.localStorage.setItem(KEY, tenantId);
  else window.localStorage.removeItem(KEY);
}

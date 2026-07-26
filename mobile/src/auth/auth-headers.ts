import { getGuestId } from "../lib/principal";
import { getAccessToken, getUserEmail } from "./auth-token";

/** The headers that identify the caller to the API — the phone's copy of
 * `web/src/lib/auth-headers.ts`:
 *
 * - signed in → `Authorization: Bearer <clerk token>` (+ `X-User-Email`, a
 *   display label for the manager screen — never identity, which is the token's
 *   `sub`)
 * - guest     → `X-Guest-Id: guest_<uuid>`
 *
 * A plain async function rather than a hook, unlike the web: Clerk's token is
 * already reachable from module scope here (`auth-token.ts`), so nothing that
 * needs to identify itself has to be a component.
 *
 * The token is fetched fresh on every call — Clerk's session token lives about
 * a minute and Clerk refreshes it under the hood, so per-call `getToken()` is
 * the supported way rather than caching one.
 */
export type AuthHeaders = Record<string, string>;

export async function authHeaders(): Promise<AuthHeaders> {
  const token = await getAccessToken();
  if (token) {
    const headers: AuthHeaders = { Authorization: `Bearer ${token}` };
    const email = getUserEmail();
    if (email) headers["X-User-Email"] = email;
    return headers;
  }
  // No token means signed out (or Clerk still loading). Fall back to the guest
  // identity, which the API accepts everywhere a student acts on their own work.
  return { "X-Guest-Id": getGuestId() };
}

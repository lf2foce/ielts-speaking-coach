type TokenOpts = { skipCache?: boolean };
type TokenProvider = (opts?: TokenOpts) => Promise<string | null>;

let accessTokenProvider: TokenProvider | null = null;

/** Wired once at startup by `<AuthBridge/>`, which holds Clerk's `getToken`.
 *
 * The indirection exists so that `api/` stays a plain module: nothing outside
 * React needs a hook to identify the caller. */
export function setAccessTokenProvider(provider: TokenProvider) {
  accessTokenProvider = provider;
}

// Clerk's getToken() does a network round-trip to refresh an expired JWT. On a
// stalled network it can hang indefinitely — and because this runs *before* the
// request's own AbortController, an un-timed hang here freezes every call past
// its timeout (the classic "loads forever"). Time-box it so a token failure
// becomes a bounded error the UI can recover from.
const TOKEN_TIMEOUT_MS = 8000;

async function fetchTokenOnce(opts?: TokenOpts): Promise<string | null> {
  if (!accessTokenProvider) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      accessTokenProvider(opts),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Token refresh timed out")), TOKEN_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A Clerk session token, or null when signed out.
 *
 * `forceFresh` maps to `getToken({ skipCache: true })` — used when retrying a
 * 401, where the cached token is exactly the thing that just failed. A single
 * transient failure (one weak-network beat) is retried with a fresh token rather
 * than failing the screen; the time-box means the worst case is ~2×8s.
 */
export async function getAccessToken(forceFresh = false): Promise<string | null> {
  if (!accessTokenProvider) return null;
  try {
    return await fetchTokenOnce(forceFresh ? { skipCache: true } : undefined);
  } catch {
    try {
      return await fetchTokenOnce({ skipCache: true });
    } catch {
      return null;
    }
  }
}

/** The display email of the signed-in user, if any.
 *
 * Set by `<AuthBridge/>` alongside the token provider. It rides along as
 * `X-User-Email` so a manager reading the members list sees addresses rather
 * than opaque `user_…` ids. It is a LABEL, never identity — identity is the
 * token's `sub` (IDENTITY doc §10).
 */
let userEmail: string | null = null;

export function setUserEmail(email: string | null) {
  userEmail = email;
}

export function getUserEmail(): string | null {
  return userEmail;
}

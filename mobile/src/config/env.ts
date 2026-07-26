/** Where the app reaches the Python API, and the Clerk instance it authenticates
 * against.
 *
 * `EXPO_PUBLIC_*` is inlined into the JS bundle at build time — exactly like the
 * web app's `NEXT_PUBLIC_*` — so it must be set before `expo run`/`eas build`,
 * and nothing secret may go here. The API needs no Clerk secret either: it
 * verifies the JWT against Clerk's public JWKS (IDENTITY doc §3).
 *
 * The localhost default only works in the iOS Simulator. On a physical device
 * `localhost` is the phone, not your Mac — set EXPO_PUBLIC_API_BASE to your
 * machine's LAN address (e.g. http://192.168.1.20:8000) or a deployed URL.
 */
export const API_BASE = (process.env.EXPO_PUBLIC_API_BASE ?? "http://localhost:8000").replace(
  /\/$/,
  ""
);

export const CLERK_PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";

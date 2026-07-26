"use client";

/** The anonymous guest identity.
 *
 * When there is no Clerk session the browser identifies itself with a stable
 * `guest_<uuid>` it generates once and keeps in localStorage — so a guest's tests
 * come back to them across visits on this device. On sign-in the guest's sessions
 * are claimed into the account (POST /claim) and this id is cleared; from then on
 * the identity is the verified Clerk user, not this. The `guest_` prefix is load-
 * bearing: the API's /claim only accepts ids of that shape, so a signed-in caller
 * can never point it at another user's real sessions. */
const KEY = "total.guest-id";

/** The guest id for this browser, creating one on first use. */
export function getGuestId(): string {
  if (typeof window === "undefined") return "";
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = `guest_${crypto.randomUUID()}`;
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

/** The current guest id, or null — WITHOUT minting one. The claim step reads this:
 * it shouldn't create a guest id just to check whether there's anything to merge. */
export function peekGuestId(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(KEY);
}

export function clearGuestId(): void {
  if (typeof window !== "undefined") window.localStorage.removeItem(KEY);
}

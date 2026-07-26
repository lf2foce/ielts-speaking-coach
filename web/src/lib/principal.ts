"use client";

/** A stand-in for the logged-in user, until Clerk lands.
 *
 * Generated once per browser and kept in localStorage, so the same "user" comes
 * back across visits and their history is stable — enough to build and test the
 * history feature without auth. When Clerk arrives, this is replaced by the
 * verified Clerk user id; nothing else about how history works changes. */
const KEY = "total.mock-principal-id";

export function getMockPrincipalId(): string {
  if (typeof window === "undefined") return "";
  let id = window.localStorage.getItem(KEY);
  if (!id) {
    id = `mock_${crypto.randomUUID()}`;
    window.localStorage.setItem(KEY, id);
  }
  return id;
}

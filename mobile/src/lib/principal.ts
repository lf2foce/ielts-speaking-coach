import * as Crypto from "expo-crypto";

import { storageDelete, storageGet, storageSet } from "./storage";

/** The anonymous guest identity — the phone's copy of `web/src/lib/principal.ts`.
 *
 * With no Clerk session the app identifies itself with a stable `guest_<uuid>`
 * generated once and kept in SecureStore, so a guest's tests come back to them
 * across launches on this device. On sign-in the guest's sessions are claimed
 * into the account (POST /claim) and this id is cleared.
 *
 * The `guest_` prefix is load-bearing: /claim only accepts ids of that shape, so
 * a signed-in caller can never point it at another user's real sessions.
 *
 * Unlike the web, SecureStore is async — but the id is needed synchronously on
 * the hot path of every request, so it is read once into `cached` at startup
 * (`loadGuestId`) and every later read is a memory hit. */
const KEY = "total.guest-id";

let cached: string | null = null;
let loading: Promise<string | null> | null = null;

/** Read the stored guest id into memory. Called once at startup, before the
 * first API request, so `getGuestId()` can be synchronous afterwards. Does NOT
 * mint one — an app that has only ever been used signed-in should not acquire a
 * guest identity just by launching. */
export async function loadGuestId(): Promise<string | null> {
  if (cached !== null) return cached;
  loading ??= storageGet(KEY).then((id) => {
    cached = id;
    return id;
  });
  return loading;
}

/** The guest id for this device, minting one on first use.
 *
 * Synchronous because it is called while assembling request headers. The write
 * back to SecureStore is fire-and-forget: if it loses (app killed mid-write) the
 * cost is a new guest id next launch, not a failed request.
 */
export function getGuestId(): string {
  if (cached) return cached;
  cached = `guest_${Crypto.randomUUID()}`;
  void storageSet(KEY, cached);
  return cached;
}

/** The current guest id, or null — WITHOUT minting one. The claim step reads
 * this: it shouldn't create a guest id just to check whether there's anything to
 * merge. */
export function peekGuestId(): string | null {
  return cached;
}

export async function clearGuestId(): Promise<void> {
  cached = null;
  loading = null;
  await storageDelete(KEY);
}

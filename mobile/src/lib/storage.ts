import * as SecureStore from "expo-secure-store";

/** Small persistent key/value store, for app state that must survive a restart.
 *
 * The web app keeps the guest id in `localStorage`; the phone's equivalent is
 * SecureStore. It is the keychain, so it is slower than localStorage and every
 * call is async — which is why `principal.ts` caches the guest id in memory
 * after the first read rather than hitting this on every request. */
export async function storageGet(key: string): Promise<string | null> {
  return SecureStore.getItemAsync(key).catch(() => null);
}

export async function storageSet(key: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(key, value).catch(() => undefined);
}

export async function storageDelete(key: string): Promise<void> {
  await SecureStore.deleteItemAsync(key).catch(() => undefined);
}

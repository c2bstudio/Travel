// The app lock [27]: the phone's fingerprint is asked before balances and payments are shown.
// The check is the keystore itself: the value cannot be read without a fingerprint.
import * as SecureStore from "expo-secure-store";

const FLAG = "lock-on";
const ITEM = "lock";
const OPEN_FOR = 5 * 60_000;
const ask = { requireAuthentication: true, authenticationPrompt: "Unlock your balances" };
let until = 0;
let asking: Promise<void> | undefined;

export const canLock = () => SecureStore.canUseBiometricAuthentication();
export const lockOn = async () => (await SecureStore.getItemAsync(FLAG)) === "1";

export async function setLock(on: boolean) {
  if (on) {
    await SecureStore.setItemAsync(ITEM, "open", ask);
    await SecureStore.setItemAsync(FLAG, "1");
    until = Date.now() + OPEN_FOR;
  } else {
    until = 0; // turning it off asks for the fingerprint again, however recently it was given
    await unlock();
    await dropLock();
  }
}

export async function dropLock() {
  until = 0;
  await SecureStore.deleteItemAsync(FLAG);
  await SecureStore.deleteItemAsync(ITEM);
}

/** Throws when the person does not get through. Stays open for five minutes. */
export function unlock(): Promise<void> {
  asking ??= (async () => {
    if (Date.now() < until || !(await lockOn())) return;
    const got = await SecureStore.getItemAsync(ITEM, ask).catch(() => null);
    // also null after the fingerprints on the phone changed: signing out and in again clears the lock
    if (got !== "open") throw new Error("Locked. Use your fingerprint, or sign out and in again.");
    until = Date.now() + OPEN_FOR;
  })().finally(() => (asking = undefined));
  return asking;
}

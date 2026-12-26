// The app lock [27]: the phone's fingerprint is asked when the app is opened.
// The check is the keystore itself: the value cannot be read without a fingerprint.
import * as SecureStore from "expo-secure-store";

const FLAG = "lock-on";
const ITEM = "lock";
const ask = { requireAuthentication: true, authenticationPrompt: "Unlock Trailmate" };
let asking: Promise<void> | undefined;

export const canLock = () => SecureStore.canUseBiometricAuthentication();
export const lockOn = async () => (await SecureStore.getItemAsync(FLAG)) === "1";

export async function setLock(on: boolean) {
  if (on) {
    await SecureStore.setItemAsync(ITEM, "open", ask);
    await SecureStore.setItemAsync(FLAG, "1");
  } else {
    await unlock(); // turning it off asks for the fingerprint again
    await dropLock();
  }
}

export async function dropLock() {
  await SecureStore.deleteItemAsync(FLAG); // the lock is off from here
  await SecureStore.deleteItemAsync(ITEM).catch(() => {}); // a marker left behind does not turn it on again
}

/** Throws when the person does not get through. */
export function unlock(): Promise<void> {
  asking ??= (async () => {
    if (!(await lockOn())) return;
    const got = await SecureStore.getItemAsync(ITEM, ask).catch(() => null);
    // also null after the fingerprints on the phone changed: signing out and in again clears the lock
    if (got !== "open") throw new Error("Locked. Use your fingerprint, or sign out and in again.");
  })().finally(() => (asking = undefined));
  return asking;
}

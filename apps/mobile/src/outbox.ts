// What can be seen and done without a connection: a copy of your trips, and bills waiting to be sent.
// Kept in the app's private folder, encrypted (AES-256-GCM) with a key held in the phone's keystore.
// Bills carry their own id, so sending one twice records it once.
import { AESEncryptionKey, aesDecryptAsync, aesEncryptAsync, AESSealedData } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { swapIn } from "@trailmate/shared/signins";

export type Queued = { path: string; data: unknown; label: string };
type Store = { user: string; copies: Record<string, unknown>; queue: Queued[]; refused: string[] };

const file = () => new File(Paths.document, "offline.bin");
const draft = () => new File(Paths.document, "offline.bin.tmp");
// an earlier build kept it unencrypted under these names; removed after the first encrypted write
const plain = () => [new File(Paths.document, "offline.json"), new File(Paths.document, "offline.tmp")];
const empty = (): Store => ({ user: "", copies: {}, queue: [], refused: [] });
let chain: Promise<unknown> = Promise.resolve(); // one read-modify-write at a time

const KEY = "offline-key";
let held: AESEncryptionKey | undefined;
/** null when there is none and none is wanted. */
async function key(make: boolean): Promise<AESEncryptionKey | null> {
  if (held) return held;
  const stored = await SecureStore.getItemAsync(KEY);
  if (stored) return (held = await AESEncryptionKey.import(stored, "base64"));
  if (!make) return null;
  const made = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(KEY, await made.encoded("base64"));
  return (held = made);
}

/** A file that exists but cannot be read throws: treating it as empty would overwrite unsent bills. */
async function read(): Promise<Store> {
  const old = plain().find((f) => f.exists);
  // a finished draft with no store means the app stopped between removing the old file and moving the new one.
  // While the plain copy is still there, it is the one to trust over a half-written first draft.
  const found = file().exists ? file() : old ?? (draft().exists ? draft() : undefined);
  if (!found) return empty();
  // read outside any catch: a read that fails must not pass for an empty store, which the next write would keep
  const bytes = await found.bytes();
  // the old names held plain JSON, and for one build encrypted bytes
  if (found === old) {
    try {
      return { ...empty(), ...(JSON.parse(new TextDecoder().decode(bytes)) as Partial<Store>) };
    } catch {
      // not plain: opened below like the current file
    }
  }
  const k = await key(false);
  // The key went with a reinstall or a restore, so nothing can open this file again. Say so rather than
  // pass it off as empty; signing in must still work, so it is a notice and not an error.
  if (!k) return { ...empty(), refused: ["any bill added without a connection (this phone's saved copy cannot be opened)"] };
  const text = new TextDecoder().decode(await aesDecryptAsync(AESSealedData.fromCombined(bytes), k));
  return { ...empty(), ...(JSON.parse(text) as Partial<Store>) };
}

/** `wanted` is asked again just before the store is replaced. */
function change<T>(edit: (store: Store) => T, wanted = () => true): Promise<T> {
  const next = chain.then(async () => {
    // finish an interrupted move first, so the only good copy is never written over
    if (!file().exists && draft().exists && !plain().some((f) => f.exists)) await draft().move(file());
    const store = await read();
    const out = edit(store);
    // written beside, then moved into place, so a stopped app never leaves half a file
    const next = draft();
    const locked = await aesEncryptAsync(new TextEncoder().encode(JSON.stringify(store)), (await key(true))!);
    await swapIn({
      write: async () => next.write(await locked.combined()),
      move: () => next.moveSync(file(), { overwrite: true }),
      discard: () => next.delete(),
    }, wanted);
    for (const f of plain()) if (f.exists) f.delete();
    return out;
  });
  chain = next.catch(() => {});
  return next;
}

// Goes up when the store changes hands. A request that began before then writes nothing into it.
let generation = 0;
export const holder = () => generation;

export const remember = (path: string, value: unknown, at = generation) => change((s) => void (at === generation && (s.copies[path] = value)));
export const recall = async <T,>(path: string) => (await read()).copies[path] as T | undefined;
export const waiting = async () => (await read()).queue;
export const enqueue = (item: Queued, at = generation) => change((s) => {
  if (at !== generation) throw new Error("You signed out, so this was not saved");
  s.queue.push(item);
});
export const sent = (item: Queued, at = generation) => change((s) => void (at === generation && (s.queue = s.queue.filter((q) => JSON.stringify(q) !== JSON.stringify(item)))));

/** Another person signing in on this phone must see nothing of the last one. */
export const claim = (user: string, wanted: () => boolean = () => true) => change((s) => {
  if (!wanted()) throw new Error("This sign-in was left"); // asked here, after any wait for the store
  if (s.user === user) return;
  generation++;
  // a store with no owner holds only that notice
  Object.assign(s, empty(), { user }, s.user ? {} : { refused: s.refused });
}, wanted);

/** A bill the server refused stays listed until a screen has shown it. */
export const refuse = (item: Queued, at = generation) => change((s) => {
  if (at !== generation) return; // the answer is for someone who has left
  s.queue = s.queue.filter((q) => JSON.stringify(q) !== JSON.stringify(item));
  s.refused.push(item.label);
});
export const refusals = async () => (await read()).refused;
export const seenRefusals = (shown: number) => change((s) => void s.refused.splice(0, shown)); // later ones are added at the end
// Saved places are public map data and belong to the saved map areas, so signing out leaves them.
const placesFile = () => new File(Paths.document, "places.json");
export async function savedPlaces<T>(): Promise<T[]> {
  try {
    if (placesFile().exists) return JSON.parse(await placesFile().text()) as T[];
    // the app stopped in the middle of moving a finished list into place
    const moved = new File(Paths.document, "places.tmp");
    if (moved.exists) return JSON.parse(await moved.text()) as T[];
    return ((await recall<T[]>("saved-places")) ?? []); // where an earlier build kept them
  } catch {
    return []; // a damaged copy is downloaded again with the next saved area
  }
}
/** Written beside, then moved into place, so a stopped app leaves the old list rather than half a new one. */
export async function keepPlaces(places: unknown[]) {
  const next = new File(Paths.document, "places.tmp");
  await next.write(JSON.stringify(places));
  await next.move(placesFile(), { overwrite: true });
}
export const dropPlaces = () => {
  for (const f of [placesFile(), new File(Paths.document, "places.tmp")]) if (f.exists) f.delete();
};

/** Deletes rather than rewrites, so it also clears a file that can no longer be read. */
export async function forget() {
  generation++;
  await chain;
  for (const f of [file(), draft(), ...plain()]) if (f.exists) f.delete();
}

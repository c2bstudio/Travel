// What can be seen and done without a connection: a copy of your trips, and bills waiting to be sent.
// Kept in the app's private folder. Bills carry their own id, so sending one twice records it once.
import { File, Paths } from "expo-file-system";

export type Queued = { path: string; data: unknown; label: string };
type Store = { user: string; copies: Record<string, unknown>; queue: Queued[] };

const file = () => new File(Paths.document, "offline.json");
const draft = () => new File(Paths.document, "offline.tmp");
const empty = (): Store => ({ user: "", copies: {}, queue: [] });
let chain: Promise<unknown> = Promise.resolve(); // one read-modify-write at a time

/** A file that exists but cannot be read throws: treating it as empty would overwrite unsent bills. */
async function read(): Promise<Store> {
  // a finished draft with no store means the app stopped between removing the old file and moving the new one
  const found = [file(), draft()].find((f) => f.exists);
  return found ? { ...empty(), ...(JSON.parse(await found.text()) as Partial<Store>) } : empty();
}

function change<T>(edit: (store: Store) => T): Promise<T> {
  const next = chain.then(async () => {
    // finish an interrupted move first, so the only good copy is never written over
    if (!file().exists && draft().exists) await draft().move(file());
    const store = await read();
    const out = edit(store);
    // written beside, then moved into place, so a stopped app never leaves half a file
    const next = draft();
    await next.write(JSON.stringify(store));
    await next.move(file(), { overwrite: true });
    return out;
  });
  chain = next.catch(() => {});
  return next;
}

export const remember = (path: string, value: unknown) => change((s) => void (s.copies[path] = value));
export const recall = async <T,>(path: string) => (await read()).copies[path] as T | undefined;
export const waiting = async () => (await read()).queue;
export const enqueue = (item: Queued) => change((s) => void s.queue.push(item));
export const sent = (item: Queued) => change((s) => void (s.queue = s.queue.filter((q) => JSON.stringify(q) !== JSON.stringify(item))));

/** Another person signing in on this phone must see nothing of the last one. */
export const claim = (user: string) => change((s) => {
  if (s.user !== user) Object.assign(s, empty(), { user });
});
// Saved places are public map data and belong to the saved map areas, so signing out leaves them.
const placesFile = () => new File(Paths.document, "places.json");
export async function savedPlaces<T>(): Promise<T[]> {
  try {
    if (placesFile().exists) return JSON.parse(await placesFile().text()) as T[];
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
  if (placesFile().exists) placesFile().delete();
};

/** Deletes rather than rewrites, so it also clears a file that can no longer be read. */
export async function forget() {
  await chain;
  for (const f of [file(), draft()]) if (f.exists) f.delete();
}

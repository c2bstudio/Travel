import * as SecureStore from "expo-secure-store";
import { SealedError } from "@trailmate/shared/envelope";
import { SignInLeft, signIns } from "@trailmate/shared/signins";
import { claim, enqueue, holder, recall, refusals, refuse, remember, sent, waiting } from "./outbox";
import { secureChannel } from "./session";

// The emulator reaches the dev API through `adb reverse tcp:8787 tcp:8787`.
export const BASE = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787";
const KEY = "session";

export class ApiError extends Error {
  /** `decided` is false when what was sent never got an answer from its route, so it must be kept. */
  constructor(message: string, readonly status = 0, readonly decided = true) {
    super(message);
  }
}

export const hasSession = async () => Boolean(await SecureStore.getItemAsync(KEY));
export const clearSession = () => SecureStore.deleteItemAsync(KEY);

// Passwords, email addresses, bills, payments, balances and UPI ids travel inside the encrypted session.
const SEALED = /^\/(auth\/(signup|verify|login|forgot)|account\/(password|delete|export)|trips\/view|trips\/[0-9a-f-]+\/(view|upi|expenses|settlements))$/;

/** `at` is who was signed in when the call began: no attempt at it goes out under anyone else. */
async function exchange(path: string, method: string, headers: Record<string, string>, body?: string, at?: number) {
  const token = await SecureStore.getItemAsync(KEY);
  // checked after the token is read: the store changes hands before a new token is kept
  if (at !== undefined && at !== holder()) throw new ApiError("You signed out, so this was not sent", 401, false);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  try {
    const res = await fetch(`${BASE}/v1${path}`, {
      method,
      credentials: "omit", // no cookies: the token is the only credential
      headers: { "x-client": "mobile", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body,
      signal: abort.signal,
    });
    return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
  } catch {
    // a test build on plain http names the address, so a wrong one can be seen
    throw new ApiError(BASE.startsWith("http:") ? `Cannot reach the server at ${BASE}. Check that it is running and the phone is on the same Wi-Fi.` : "Cannot reach the server");
  } finally {
    clearTimeout(timer);
  }
}

const sealed = secureChannel((path, method, body, at) => exchange(path, method, { "content-type": "application/jose" }, body, at as number | undefined));

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// one left behind must not replace whoever signed in after it
const gate = signIns();
export const abandonSignIn = gate.abandon;

export async function api<T = unknown>(path: string, method = "GET", data?: unknown, at = holder()): Promise<T> {
  const signIn = path === "/auth/login" || path === "/auth/verify" ? gate.begin() : undefined;
  let decided = true;
  let status: number;
  let json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (SEALED.test(path)) {
    try {
      const reply = await sealed(method, path, data, at);
      ({ status, body: json } = reply);
      decided = reply.sealed === true;
    } catch (e) {
      // no session key, or an answer that cannot be read: nothing is known about what was sent
      if (e instanceof SealedError) throw new ApiError(e.message, 400, false);
      throw e;
    }
  } else {
    const res = await exchange(path, method, data ? { "content-type": "application/json" } : {}, data ? JSON.stringify(data) : undefined, at);
    status = res.status;
    // many writes answer 201 or 204 with nothing: that is success
    if (!res.text && status < 400) return null as T;
    json = parse(res.text);
  }
  if (status === 204) return null as T;
  if (status >= 400) throw new ApiError(json?.title ?? "Something went wrong", status, decided);
  if (json === null) throw new ApiError("Something went wrong", status);
  // only sign-in answers carry a session; an invite answer also has a `token` and must not replace it
  if (signIn) {
    // The store changes hands before the token is kept, so no start of the app can pair one person's
    // session with another's trips. An answer that does not say who it is erases nothing and signs no one in.
    if (typeof json.id !== "string") throw new ApiError("The server needs an update before you can sign in");
    const { id, token } = json;
    await signIn({
      claim: (wanted) => claim(id, wanted).catch(() => { throw new ApiError("This phone's storage could not be prepared. Try again"); }),
      keep: () => SecureStore.setItemAsync(KEY, token),
      drop: () => SecureStore.deleteItemAsync(KEY),
    }).catch((e) => { throw e instanceof SignInLeft ? new ApiError(e.message, 401) : e; });
  }
  return json as T;
}

// an earlier build saved the trip list and each trip under the addresses it read then
const earlier = (path: string) => /^(\/trips(?:\/[0-9a-f-]+)?)\/view$/.exec(path)?.[1];

/** A read that falls back to the last copy when there is no connection. */
export async function cached<T>(path: string, method = "GET", body?: unknown): Promise<{ data: T; offline: boolean }> {
  const at = holder();
  try {
    const data = await api<T>(path, method, body);
    await remember(path, data, at).catch(() => {}); // no room for a copy is no reason to hide what arrived
    return { data, offline: false };
  } catch (e) {
    const old = earlier(path);
    const copy = e instanceof ApiError && e.status === 0 ? await recall<T>(path) ?? (old ? await recall<T>(old) : undefined) : undefined;
    if (copy === undefined) throw e;
    return { data: copy, offline: true };
  }
}

/** Money and UPI ids are read with a POST, so the answer can be sealed. */
export const readSealed = <T>(path: string) => cached<T>(path, "POST", {});

/** Sends now, or keeps it for later when there is no connection. Only for writes that carry their own id. */
export async function send(path: string, data: unknown, label: string): Promise<"sent" | "kept"> {
  const at = holder();
  try {
    await api(path, "POST", data);
    return "sent";
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    await enqueue({ path, data, label }, at);
    return "kept";
  }
}

let flushing: Promise<string[]> | undefined;
export const notSaved = (refused: string[]) => `Please enter these again: ${refused.join(", ")}`;
/** Sends what is waiting, oldest first. Returns what the server has refused and no screen has shown yet. */
export function flush(): Promise<string[]> {
  flushing ??= (async () => {
    const at = holder();
    for (const item of await waiting()) {
      if (at !== holder()) break; // signed out or changed hands: nothing more goes under the new session
      try {
        await api(item.path, "POST", item.data, at);
      } catch (e) {
        // no connection, no secure session, signed out, busy or a server fault: keep it for the next try
        if (!(e instanceof ApiError) || !e.decided || e.status === 0 || e.status === 401 || e.status === 429 || e.status >= 500) break;
        await refuse(item, at);
        continue;
      }
      await sent(item, at);
    }
    return refusals();
  })().finally(() => (flushing = undefined));
  return flushing;
}

import * as SecureStore from "expo-secure-store";
import { enqueue, recall, remember, sent, waiting } from "./outbox";

// The emulator reaches the dev API through `adb reverse tcp:8787 tcp:8787`.
const BASE = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787";
const KEY = "session";

export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

export const hasSession = async () => Boolean(await SecureStore.getItemAsync(KEY));
export const clearSession = () => SecureStore.deleteItemAsync(KEY);

export async function api<T = unknown>(path: string, method = "GET", data?: unknown): Promise<T> {
  const token = await SecureStore.getItemAsync(KEY);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  let res: Response;
  try {
    res = await fetch(`${BASE}/v1${path}`, {
      method,
      credentials: "omit", // no cookies: the token is the only credential
      headers: {
        "x-client": "mobile",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(data ? { "content-type": "application/json" } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      signal: abort.signal,
    });
  } catch {
    throw new ApiError("Cannot reach the server");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return null as T;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(json?.title ?? "Something went wrong", res.status);
  // only sign-in answers carry a session; an invite answer also has a `token` and must not replace it
  if (path === "/auth/login" || path === "/auth/verify") await SecureStore.setItemAsync(KEY, json.token);
  return json as T;
}

/** A read that falls back to the last copy when there is no connection. */
export async function cached<T>(path: string): Promise<{ data: T; offline: boolean }> {
  try {
    const data = await api<T>(path);
    await remember(path, data).catch(() => {}); // no room for a copy is no reason to hide what arrived
    return { data, offline: false };
  } catch (e) {
    const copy = e instanceof ApiError && e.status === 0 ? await recall<T>(path) : undefined;
    if (copy === undefined) throw e;
    return { data: copy, offline: true };
  }
}

/** Sends now, or keeps it for later when there is no connection. Only for writes that carry their own id. */
export async function send(path: string, data: unknown, label: string): Promise<"sent" | "kept"> {
  try {
    await api(path, "POST", data);
    return "sent";
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    await enqueue({ path, data, label });
    return "kept";
  }
}

let flushing: Promise<string> | undefined;
/** Sends what is waiting, oldest first. Returns a message about anything the server refused. */
export function flush(): Promise<string> {
  flushing ??= (async () => {
    const refused: string[] = [];
    for (const item of await waiting()) {
      try {
        await api(item.path, "POST", item.data);
      } catch (e) {
        const status = e instanceof ApiError ? e.status : 0;
        // no connection, signed out, busy or a server fault: keep it for the next try
        if (status === 0 || status === 401 || status === 429 || status >= 500) break;
        refused.push(item.label);
      }
      await sent(item);
    }
    return refused.length ? `Not saved, please enter again: ${refused.join(", ")}` : "";
  })().finally(() => (flushing = undefined));
  return flushing;
}

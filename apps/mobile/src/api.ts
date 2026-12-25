import * as SecureStore from "expo-secure-store";
import { SealedError } from "@trailmate/shared/envelope";
import { enqueue, recall, remember, sent, waiting } from "./outbox";
import { secureChannel } from "./session";

// The emulator reaches the dev API through `adb reverse tcp:8787 tcp:8787`.
export const BASE = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8787";
const KEY = "session";

export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

export const hasSession = async () => Boolean(await SecureStore.getItemAsync(KEY));
export const clearSession = () => SecureStore.deleteItemAsync(KEY);

// Passwords, email addresses, balances and UPI ids travel inside the encrypted session.
const SEALED = /^\/(auth\/(signup|verify|login|forgot)|account\/(password|delete|export)|trips\/view|trips\/[0-9a-f-]+\/(view|upi))$/;

async function exchange(path: string, method: string, headers: Record<string, string>, body?: string) {
  const token = await SecureStore.getItemAsync(KEY);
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

const sealed = secureChannel((path, method, body) => exchange(path, method, { "content-type": "application/jose" }, body));

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function api<T = unknown>(path: string, method = "GET", data?: unknown): Promise<T> {
  let status: number;
  let json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (SEALED.test(path)) {
    try {
      ({ status, body: json } = await sealed(method, path, data));
    } catch (e) {
      if (e instanceof SealedError) throw new ApiError(e.message, 400);
      throw e;
    }
  } else {
    const res = await exchange(path, method, data ? { "content-type": "application/json" } : {}, data ? JSON.stringify(data) : undefined);
    status = res.status;
    // many writes answer 201 or 204 with nothing: that is success
    if (!res.text && status < 400) return null as T;
    json = parse(res.text);
  }
  if (status === 204) return null as T;
  if (status >= 400) throw new ApiError(json?.title ?? "Something went wrong", status);
  if (json === null) throw new ApiError("Something went wrong", status);
  // only sign-in answers carry a session; an invite answer also has a `token` and must not replace it
  if (path === "/auth/login" || path === "/auth/verify") await SecureStore.setItemAsync(KEY, json.token);
  return json as T;
}

/** A read that falls back to the last copy when there is no connection. */
export async function cached<T>(path: string, method = "GET", body?: unknown): Promise<{ data: T; offline: boolean }> {
  try {
    const data = await api<T>(path, method, body);
    await remember(path, data).catch(() => {}); // no room for a copy is no reason to hide what arrived
    return { data, offline: false };
  } catch (e) {
    const copy = e instanceof ApiError && e.status === 0 ? await recall<T>(path) : undefined;
    if (copy === undefined) throw e;
    return { data: copy, offline: true };
  }
}

/** Money and UPI ids are read with a POST, so the answer can be sealed. */
export const readSealed = <T>(path: string) => cached<T>(path, "POST", {});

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

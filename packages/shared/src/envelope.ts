// The phone's side of the encrypted session (docs/17 section 7): JWE compact, AES-256-GCM,
// with the session key sent once under the server's RSA key. The primitives are passed in, so the
// same code runs on the phone and in the server's tests.
export type Primitives = {
  random(length: number): Uint8Array;
  seal(key: Uint8Array, iv: Uint8Array, data: Uint8Array, aad: Uint8Array): Promise<{ ct: Uint8Array; tag: Uint8Array }>;
  open(key: Uint8Array, iv: Uint8Array, ct: Uint8Array, tag: Uint8Array, aad: Uint8Array): Promise<Uint8Array>;
  /** RSA-OAEP with SHA-256, using the server's public key that ships with the app. */
  wrap(data: Uint8Array): Uint8Array;
};

export type Reply = { status: number; type: string; text: string };
/** `context` is whatever the caller of a request gave, on every attempt at it. */
export type Post = (path: string, method: string, body: string, context?: unknown) => Promise<Reply>;

export class SealedError extends Error {}

const KEY_EXPIRED = "urn:trailmate:key-expired";

export const toB64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
export const fromB64u = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const bytes = (text: string) => new TextEncoder().encode(text);

async function seal(p: Primitives, header: object, key: Uint8Array, value: unknown, encryptedKey?: Uint8Array): Promise<string> {
  const head = toB64u(bytes(JSON.stringify(header)));
  const iv = p.random(12);
  const { ct, tag } = await p.seal(key, iv, bytes(JSON.stringify(value)), bytes(head));
  return [head, encryptedKey ? toB64u(encryptedKey) : "", toB64u(iv), toB64u(ct), toB64u(tag)].join(".");
}

/** Opens an answer and checks that it is the answer to this message, not a recording of something else. */
async function open(p: Primitives, key: Uint8Array, compact: string, jti: string): Promise<unknown> {
  const [head, , iv, ct, tag, extra] = compact.split(".");
  if (!head || !iv || ct === undefined || !tag || extra !== undefined) throw new SealedError("The server's answer could not be read");
  let header: { alg?: string; enc?: string; jti?: string; rsp?: boolean };
  let value: unknown;
  try {
    header = JSON.parse(new TextDecoder().decode(fromB64u(head)));
    value = JSON.parse(new TextDecoder().decode(await p.open(key, fromB64u(iv), fromB64u(ct), fromB64u(tag), bytes(head))));
  } catch {
    throw new SealedError("The server's answer could not be read");
  }
  if (header.alg !== "dir" || header.enc !== "A256GCM" || header.rsp !== true || header.jti !== jti) {
    throw new SealedError("The server's answer did not match the request");
  }
  return value;
}

type Session = { id: string; key: Uint8Array; until: number; offset: number };

export function sealedChannel(p: Primitives, post: Post, now = () => Date.now()) {
  let pending: Promise<Session> | undefined;
  const message = () => toB64u(p.random(16));

  async function exchange(): Promise<Session> {
    const key = p.random(32);
    const cek = p.random(32);
    const jti = message();
    const header = { alg: "RSA-OAEP-256", enc: "A256GCM", jti, htm: "POST", htu: "/v1/session-key" };
    const reply = await post("/session-key", "POST", await seal(p, header, cek, { key: toB64u(key) }, p.wrap(cek)));
    // never carry on unencrypted: no session means no sign-in
    if (reply.status !== 200 || !reply.type.startsWith("application/jose")) {
      throw new SealedError(reply.status === 429 ? "Too many tries. Wait a minute and try again" : "Secure sign-in is not available. Update the app or try again later");
    }
    const made = (await open(p, key, reply.text, jti)) as { id: string; expiresIn: number; now: number };
    return { id: made.id, key, until: now() + (made.expiresIn - 60) * 1000, offset: made.now - Math.floor(now() / 1000) };
  }

  async function session(): Promise<Session> {
    const current = await pending?.catch(() => undefined);
    if (current && current.until > now()) return current;
    pending = exchange();
    return pending;
  }

  /** `path` is what follows /v1. A refusal the server sends in the clear is returned as it is. */
  // `sealed` marks an answer the route itself gave; one sent in the clear decided nothing about the content
  return async function request(method: string, path: string, data: unknown, context?: unknown, again = true): Promise<{ status: number; body: unknown; sealed?: boolean }> {
    const s = await session();
    const jti = message();
    const header = { alg: "dir", enc: "A256GCM", kid: s.id, jti, iat: Math.floor(now() / 1000) + s.offset, htm: method, htu: `/v1${path}` };
    const reply = await post(path, method, await seal(p, header, s.key, data), context);
    if (reply.type.startsWith("application/jose")) return { status: reply.status, body: await open(p, s.key, reply.text, jti), sealed: true };
    if (reply.status === 204) return { status: 204, body: null };
    if (reply.status < 400) throw new SealedError("The server's answer was not encrypted");
    let problem: { type?: string } | null;
    try {
      problem = JSON.parse(reply.text);
    } catch {
      problem = null;
    }
    if (again && reply.status === 409 && problem?.type === KEY_EXPIRED) {
      pending = undefined;
      return request(method, path, data, context, false); // once, with a new session key
    }
    return { status: reply.status, body: problem };
  };
}

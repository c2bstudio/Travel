// The server's side of the encrypted session (docs/17 section 7). A request sent as application/jose
// is opened here and its answer sealed with the same key; routes see ordinary JSON.
import { createPrivateKey, randomBytes, type KeyObject } from "node:crypto";
import { Hono, type MiddlewareHandler } from "hono";
import { compactDecrypt, CompactEncrypt, decodeProtectedHeader } from "jose";
import { z } from "zod";
import { clientIp, limit, perIp, Problem, type Env } from "./http";

const TTL = 3600; // seconds a session key lives
const SKEW = 300; // how far a message's time may be from ours
const MAX_KEYS = 10_000;
const MAX_SEEN = 200_000; // about 30 MB when full
// Each message id is held for twice SKEW, so one address holds at most 10 * PER_IP: filling the list takes 34 of them.
const PER_IP = 600; // encrypted requests a minute
const TYPE = "application/jose";
const expired = () => new Problem(409, "Encrypted session expired", undefined, "urn:trailmate:key-expired");
const refused = () => new Problem(400, "The encrypted request was refused");

// shortcut: held in this process, like the rate limits. Move both to Redis before a second instance.
const sessions = new Map<string, { key: Uint8Array; until: number }>();
const seen = new Map<string, number>(); // message id -> when it may be forgotten

export const resetSessions = () => { sessions.clear(); seen.clear(); }; // tests only

/** The current key and the one before it, so a key can be changed without breaking installed apps. */
function privateKeys(): KeyObject[] {
  return [process.env.SERVER_RSA_PRIVATE_KEY, process.env.SERVER_RSA_PRIVATE_KEY_PREVIOUS]
    .filter((v): v is string => Boolean(v))
    .map((v) => createPrivateKey(Buffer.from(v, "base64").toString("utf8")));
}

const sealed = (value: unknown, key: Uint8Array, header: Record<string, unknown>) =>
  new CompactEncrypt(new TextEncoder().encode(JSON.stringify(value)))
    .setProtectedHeader({ ...header, alg: "dir", enc: "A256GCM", rsp: true })
    .encrypt(key);

const Header = z.object({ jti: z.string().regex(/^[\w-]{16,64}$/), htm: z.string(), htu: z.string() });
const Offered = z.strictObject({ key: z.string().regex(/^[\w-]{43}$/) }); // 32 bytes

export const sessionKey = new Hono<Env>().post("/session-key", perIp("session-key", 30), async (c) => {
  if (!c.req.header("content-type")?.startsWith(TYPE)) throw refused();
  const text = await c.req.text();
  let jti = "";
  let key: Uint8Array | undefined;
  for (const secret of privateKeys()) {
    try {
      const got = await compactDecrypt(text, secret, { keyManagementAlgorithms: ["RSA-OAEP-256"], contentEncryptionAlgorithms: ["A256GCM"] });
      const header = Header.parse(got.protectedHeader);
      if (header.htm !== "POST" || header.htu !== c.req.path) break;
      jti = header.jti;
      key = Buffer.from(Offered.parse(JSON.parse(new TextDecoder().decode(got.plaintext))).key, "base64url");
      break;
    } catch {
      // the other key may open it; a message neither can open is refused below
    }
  }
  if (!key) throw refused();
  const now = Date.now();
  if (sessions.size >= MAX_KEYS) sessions.delete(sessions.keys().next().value!); // oldest first
  const id = randomBytes(16).toString("base64url");
  sessions.set(id, { key, until: now + TTL * 1000 });
  const answer = await sealed({ id, expiresIn: TTL, now: Math.floor(now / 1000) }, key, { kid: id, jti });
  return c.body(answer, 200, { "content-type": TYPE, "cache-control": "no-store" });
});

/** A message id is accepted once. When the list is full of live ids, refuse rather than forget one. */
function remember(jti: string, now: number) {
  // every id is kept equally long, so the oldest are at the front: no walk over the whole list when it is full
  for (const [id, until] of seen) {
    if (until >= now) break;
    seen.delete(id);
  }
  if (seen.has(jti)) throw refused();
  if (seen.size >= MAX_SEEN) throw new Problem(429, "Too many requests, try again shortly", SKEW);
  seen.set(jti, Date.now() + SKEW * 2000); // stamped on entry, not on arrival, so the list stays in this order
}

export const envelope: MiddlewareHandler<Env> = async (c, next) => {
  if (c.req.path === "/v1/session-key" || !c.req.header("content-type")?.startsWith(TYPE)) return next();
  // before anything is opened or remembered: nobody is signed in yet, so the address is all there is to count by
  limit(`sealed:${clientIp(c)}`, PER_IP);
  const text = await c.req.text();
  let kid: unknown;
  try {
    kid = decodeProtectedHeader(text).kid;
  } catch {
    throw refused();
  }
  const session = typeof kid === "string" ? sessions.get(kid) : undefined;
  const now = Date.now();
  if (!session || session.until < now) throw expired();

  let jti: string;
  let data: unknown;
  try {
    const got = await compactDecrypt(text, session.key, { keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"] });
    const header = Header.extend({ iat: z.number().int() }).parse(got.protectedHeader);
    // bound to this method and route, and fresh: a recorded message cannot be used elsewhere or later
    if (header.htm !== c.req.method || header.htu !== c.req.path || Math.abs(now / 1000 - header.iat) > SKEW) throw refused();
    jti = header.jti;
    data = JSON.parse(new TextDecoder().decode(got.plaintext));
  } catch {
    throw refused();
  }
  remember(jti, now);
  c.set("sealed", { data });

  await next();

  const answer = await c.res.text();
  if (!answer) return;
  const headers = new Headers(c.res.headers);
  headers.set("content-type", TYPE);
  headers.delete("content-length");
  const status = c.res.status;
  const out = await sealed(JSON.parse(answer), session.key, { kid, jti });
  c.res = undefined;
  c.res = new Response(out, { status, headers });
};

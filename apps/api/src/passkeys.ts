// Sign in with the device's fingerprint, face or PIN (WebAuthn). The device keeps the private key;
// only the public key is stored here.
import { randomBytes } from "node:crypto";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { confirm } from "./account";
import { requireUser, sessionToken, sha256, startSession } from "./auth";
import { audit, audited, inTransaction, pool } from "./db";
import { body, notFound, perIp, Problem, type Env } from "./http";

const COOKIE = "__Host-wa";
const MINUTES = 5;
const site = () => new URL(process.env.APP_ORIGIN ?? "http://localhost:8787");
const text = z.string().min(1).max(10_000);

// z.object, not strictObject: browsers add fields to these over time; unknown ones are dropped, never stored
const credential = { id: z.string().min(1).max(1400), rawId: z.string().min(1).max(1400), type: z.literal("public-key"), clientExtensionResults: z.object({}).default({}) };
const Registration = z.object({ ...credential, response: z.object({ clientDataJSON: text, attestationObject: text, transports: z.array(z.string().max(20)).max(8).optional() }) });
const Assertion = z.object({ ...credential, response: z.object({ clientDataJSON: text, authenticatorData: text, signature: text, userHandle: z.string().max(200).nullish() }) });

async function remember(c: Context<Env>, challenge: string, userId: string | null) {
  const id = randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO webauthn_challenges (id_hash, user_id, challenge, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))", [sha256(id), userId, challenge, MINUTES]);
  setCookie(c, COOKIE, id, { httpOnly: true, secure: true, sameSite: "Strict", path: "/", maxAge: MINUTES * 60 });
}

/** Each challenge works once, whether or not the answer turns out to be good. */
async function spend(c: Context<Env>, userId: string | null) {
  const id = getCookie(c, COOKIE);
  deleteCookie(c, COOKIE, { path: "/", secure: true });
  const found = id && (await pool.query<{ challenge: string }>(
    "DELETE FROM webauthn_challenges WHERE id_hash = $1 AND expires_at > now() AND user_id IS NOT DISTINCT FROM $2 RETURNING challenge",
    [sha256(id), userId],
  )).rows[0]?.challenge;
  if (!found) throw new Problem(401, "That took too long. Try again");
  return found;
}

const tooMany = () => new Problem(409, "Remove a passkey before adding another");

async function registrationOptions(c: Context<Env>, userId: string, email: string, name: string) {
  const mine = await pool.query<{ id: string }>("SELECT id FROM passkeys WHERE user_id = $1", [userId]);
  if (mine.rows.length >= 10) throw tooMany();
  const options = await generateRegistrationOptions({
    rpName: "Trailmate", rpID: site().hostname, userName: email, userDisplayName: name,
    userID: new TextEncoder().encode(userId), excludeCredentials: mine.rows,
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await remember(c, options.challenge, userId);
  return options;
}

async function register(c: Context<Env>, userId: string, response: z.infer<typeof Registration>, name: string) {
  const expectedChallenge = await spend(c, userId);
  const result = await verifyRegistrationResponse({
    response: response as RegistrationResponseJSON, expectedChallenge,
    expectedOrigin: site().origin, expectedRPID: site().hostname, requireUserVerification: true,
  }).catch(() => undefined);
  if (!result?.verified) throw new Problem(400, "Your device did not confirm the passkey");
  const made = result.registrationInfo.credential;
  // One at a time per person, under the lock a password reset takes: it is saved only while the session that
  // asked still stands, and two at once cannot both pass the limit.
  await inTransaction(async (db) => {
    await db.query("SELECT 1 FROM user_credentials WHERE user_id = $1 FOR UPDATE", [userId]);
    const session = await db.query("SELECT 1 FROM sessions WHERE id_hash = $1 AND user_id = $2 FOR SHARE", [sha256(sessionToken(c)!), userId]);
    if (!session.rowCount) throw new Problem(401, "Sign in first");
    if ((await db.query("SELECT 1 FROM passkeys WHERE user_id = $1", [userId])).rows.length >= 10) throw tooMany();
    const saved = await db.query("INSERT INTO passkeys (id, user_id, public_key, counter, name) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING",
      [made.id, userId, Buffer.from(made.publicKey), made.counter, name]);
    if (!saved.rowCount) throw new Problem(409, "That passkey is already added");
    await audit(db, userId, "passkey.add", c.get("requestId"));
  });
}

async function loginOptions(c: Context<Env>) {
  // no list of allowed credentials: the device offers its own, so nothing reveals who has an account
  const options = await generateAuthenticationOptions({ rpID: site().hostname, userVerification: "required" });
  await remember(c, options.challenge, null);
  return options;
}

async function verifyLogin(c: Context<Env>, response: z.infer<typeof Assertion>) {
  const refused = () => new Problem(401, "That passkey did not work. Use your password instead");
  const expectedChallenge = await spend(c, null);
  const found = (await pool.query<{ id: string; public_key: Buffer; counter: string; user_id: string; name: string }>(
    `SELECT p.id, p.public_key, p.counter, p.user_id, u.name FROM passkeys p JOIN users u ON u.id = p.user_id
      WHERE p.id = $1 AND u.verified_at IS NOT NULL AND u.deleted_at IS NULL`,
    [response.id],
  )).rows[0];
  if (!found) throw refused();
  const result = await verifyAuthenticationResponse({
    response: response as AuthenticationResponseJSON, expectedChallenge,
    expectedOrigin: site().origin, expectedRPID: site().hostname, requireUserVerification: true,
    credential: { id: found.id, publicKey: new Uint8Array(found.public_key), counter: Number(found.counter) },
  }).catch(() => undefined);
  if (!result?.verified) throw refused();
  await pool.query("UPDATE passkeys SET counter = $2, last_used_at = now() WHERE id = $1", [found.id, result.authenticationInfo.newCounter]);
  return { passkeyId: found.id, userId: found.user_id, name: found.name, refused };
}

const SESSION_PROOF = `INSERT INTO sessions (id_hash, user_id, expires_at, client)
     SELECT $1::bytea, user_id, now() + make_interval(days => $3), $5 FROM passkeys WHERE user_id = $2 AND id = $4 FOR SHARE`;

export const passkeyLogin = new Hono<Env>()
  .post("/options", perIp("passkey-options", 20), async (c) => c.json(await loginOptions(c)))
  .post("/", perIp("passkey", 10), async (c) => {
    const { response } = await body(c, z.strictObject({ response: Assertion }));
    const me = await verifyLogin(c, response);
    return c.json({ name: me.name, id: me.userId, ...(await startSession(c, me.userId, SESSION_PROOF, me.passkeyId, me.refused())) });
  });

export const passkeys = new Hono<Env>()
  .use(requireUser)
  .get("/", async (c) => c.json({
    passkeys: (await pool.query("SELECT id, name, created_at, last_used_at FROM passkeys WHERE user_id = $1 ORDER BY created_at", [c.get("userId")])).rows,
  }))
  // adding a way to sign in needs the password again, so a borrowed session cannot plant one
  .post("/options", async (c) => {
    const { password } = await body(c, z.strictObject({ password: z.string().min(1).max(200) }));
    const me = await confirm(c.get("userId"), password);
    return c.json(await registrationOptions(c, c.get("userId"), me.email, me.name));
  })
  .post("/", async (c) => {
    const input = await body(c, z.strictObject({ name: z.string().trim().min(1).max(40), response: Registration }));
    await register(c, c.get("userId"), input.response, input.name);
    return c.body(null, 201);
  })
  .delete("/:id", async (c) => {
    const gone = await audited(c.get("userId"), "passkey.remove", c.get("requestId"), "DELETE FROM passkeys WHERE id = $1 AND user_id = $2", [c.req.param("id").slice(0, 1400), c.get("userId")]);
    if (!gone) throw notFound();
    return c.body(null, 204);
  });

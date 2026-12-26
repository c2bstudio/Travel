import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { passwordProblem } from "../public/password.js";
import { audit, audited, pool } from "./db";
import { body, limit, perIp, Problem, type Env } from "./http";
import { mail } from "./mail";

const derive = promisify(argon2);
const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }; // OWASP argon2id minimum
const SESSION_DAYS = 7;
export const IDLE = "24 hours";
export const COOKIE = "__Host-sid";
const PASSWORD_PROOF = `INSERT INTO sessions (id_hash, user_id, expires_at, client)
     SELECT $1::bytea, user_id, now() + make_interval(days => $3), $5 FROM user_credentials
      WHERE user_id = $2 AND password_hash = $4 FOR SHARE`;

export const sha256 = (s: string) => createHash("sha256").update(s).digest();

export async function hashPassword(password: string, salt = randomBytes(16)): Promise<string> {
  const tag = await derive("argon2id", { ...PARAMS, message: password, nonce: salt });
  return `${salt.toString("base64")}.${tag.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", tag = ""] = stored.split(".");
  const actual = (await hashPassword(password, Buffer.from(salt, "base64"))).split(".")[1]!;
  return actual.length === tag.length && timingSafeEqual(Buffer.from(actual), Buffer.from(tag));
}

// Verified against when the email is unknown, so both failures take the same time.
const DUMMY = hashPassword(randomBytes(16).toString("hex"));

// The mobile app keeps a bearer token in the device keystore instead of a cookie. Browsers always send
// Origin on a POST, so requiring its absence means page script can never be handed a token.
const wantsToken = (c: Context<Env>) => c.req.header("x-client") === "mobile" && !c.req.header("origin");

const bearer = (c: Context<Env>) => /^Bearer +([\w-]{20,100})$/i.exec(c.req.header("authorization") ?? "")?.[1];
export const sessionToken = (c: Context<Env>) => (c.req.header("authorization") ? bearer(c) : getCookie(c, COOKIE));

/** Starts a session and returns what to add to the response body: the token for mobile, nothing for browsers. */
/** `insert` writes the session only while what was just checked (password or passkey) still stands. */
export async function startSession(c: Context<Env>, userId: string, insert: string, proof: string, refused: Problem): Promise<{ token?: string }> {
  const old = sessionToken(c);
  if (old) await pool.query("DELETE FROM sessions WHERE id_hash = $1", [sha256(old)]);
  await pool.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()", [userId]);
  const token = randomBytes(32).toString("base64url");
  // The row lock makes a reset or removal running at the same moment either finish first (no session)
  // or wait and then delete this session.
  const made = await audited(userId, "session.start", c.get("requestId"), insert,
    [sha256(token), userId, SESSION_DAYS, proof, wantsToken(c) ? "phone" : "web"], insert === PASSWORD_PROOF ? "password" : "passkey");
  if (!made) throw refused;
  if (wantsToken(c)) return { token };
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400 });
  return {};
}

export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  const token = sessionToken(c);
  const found = token
    ? await pool.query<{ user_id: string }>(
        "UPDATE sessions SET last_seen_at = now() WHERE id_hash = $1 AND expires_at > now() AND last_seen_at > now() - $2::interval RETURNING user_id",
        [sha256(token), IDLE],
      )
    : undefined;
  const userId = found?.rows[0]?.user_id;
  if (!userId) throw new Problem(401, "Sign in first");
  limit(`user:${userId}`, 120);
  c.set("userId", userId);
  await next();
};

const email = z.email().max(254).transform((s) => s.toLowerCase());
const password = z.string().min(8).max(200);
// accept: the terms and privacy notice, and being 13 or older
const Signup = z.strictObject({ email, password, name: z.string().trim().min(1).max(60), accept: z.literal(true) });
// Sign-in checks size only: a badly formed email or short password gets the same answer as a wrong one.
const attempt = z.string().min(1).max(200);
const Login = z.strictObject({ email: z.string().trim().max(254).transform((s) => s.toLowerCase()), password: attempt });

type Account = { id: string; name: string; password_hash: string; verified: boolean };

async function account(address: string) {
  const found = await pool.query<Account>(
    "SELECT u.id, u.name, p.password_hash, u.verified_at IS NOT NULL AS verified FROM users u JOIN user_credentials p ON p.user_id = u.id WHERE u.email = $1 AND u.deleted_at IS NULL",
    [address],
  );
  return found.rows[0];
}

const origin = () => process.env.APP_ORIGIN ?? "http://localhost:8787";

/** Refuses a weak new password. The answer depends only on what was typed, so it says nothing about accounts. */
function requireStrong(value: string, address: string, name: string) {
  const why = passwordProblem(value, address, name);
  if (why) throw new Problem(400, why);
}

// not awaited and never rethrown: a mail failure must not make known and unknown emails answer differently
const send = (c: Context<Env>, mailing: Promise<void>) =>
  void mailing.catch((e: Error) => console.error(JSON.stringify({ requestId: c.get("requestId"), error: `mail: ${e.message}` })));

export const auth = new Hono<Env>()
  // The answer is the same whether or not the email is already registered.
  .post("/signup", perIp("signup", 5), async (c) => {
    const input = await body(c, Signup);
    limit(`signup:${input.email}`, 3, 5 * 60_000);
    requireStrong(input.password, input.email, input.name);
    const hash = await hashPassword(input.password);
    const token = randomBytes(32).toString("base64url");
    const db = await pool.connect();
    let id: string | undefined;
    try {
      await db.query("BEGIN");
      // an unverified account can be claimed again; a verified one is left alone
      const made = await db.query<{ id: string }>(
        `INSERT INTO users (email, name, terms_accepted_at) VALUES ($1, $2, now())
         ON CONFLICT (email) DO UPDATE SET name = excluded.name, terms_accepted_at = now() WHERE users.verified_at IS NULL RETURNING id`,
        [input.email, input.name],
      );
      id = made.rows[0]?.id;
      if (id) {
        await db.query(
          "INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET password_hash = excluded.password_hash",
          [id, hash],
        );
        await db.query(
          `WITH link AS (
             INSERT INTO email_tokens (user_id, id_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')
             ON CONFLICT (user_id) DO UPDATE SET id_hash = excluded.id_hash, expires_at = excluded.expires_at RETURNING user_id
           )
           INSERT INTO audit_log (user_id, action, request_id) SELECT user_id, 'account.signup', $3 FROM link`,
          [id, sha256(token), c.get("requestId")],
        );
      }
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
    if (id) send(c, mail.sendVerification(input.email, `${origin()}/?verify=${token}`));
    return c.json({ message: "Check your email for a link to finish creating the account" }, 202);
  })
  // Needs the password too, so a link sent for someone else's signup cannot be used by clicking it.
  .post("/verify", perIp("verify", 10), async (c) => {
    const input = await body(c, z.strictObject({ token: z.string().min(1).max(100), password: attempt }));
    const found = await pool.query<Account>(
      `SELECT u.id, u.name, p.password_hash, false AS verified FROM email_tokens t
         JOIN users u ON u.id = t.user_id JOIN user_credentials p ON p.user_id = u.id
        WHERE t.id_hash = $1 AND t.expires_at > now() AND u.verified_at IS NULL`,
      [sha256(input.token)],
    );
    const user = found.rows[0];
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await DUMMY));
    if (!user || !ok) throw new Problem(401, "That code or password is incorrect");
    const used = await pool.query("DELETE FROM email_tokens WHERE user_id = $1 AND id_hash = $2", [user.id, sha256(input.token)]);
    if (!used.rowCount) throw new Problem(401, "That code or password is incorrect");
    await audited(user.id, "account.verify", c.get("requestId"), "UPDATE users SET verified_at = now() WHERE id = $1", [user.id]);
    return c.json({ name: user.name, id: user.id, ...(await startSession(c, user.id, PASSWORD_PROOF, user.password_hash, new Problem(401, "Email or password is incorrect"))) });
  })
  .post("/login", perIp("login", 10), async (c) => {
    const input = await body(c, Login);
    limit(`login:${input.email}`, 10, 5 * 60_000);
    const user = await account(input.email);
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await DUMMY));
    if (!user || !ok || !user.verified) throw new Problem(401, "Email or password is incorrect");
    return c.json({ name: user.name, id: user.id, ...(await startSession(c, user.id, PASSWORD_PROOF, user.password_hash, new Problem(401, "Email or password is incorrect"))) });
  })
  // Same answer and same single query whether or not the account exists.
  .post("/forgot", perIp("forgot", 5), async (c) => {
    const input = await body(c, z.strictObject({ email }));
    limit(`forgot:${input.email}`, 3, 5 * 60_000);
    const token = randomBytes(32).toString("base64url");
    // one token per account: verification is for unverified accounts, reset is for verified ones
    const made = await pool.query(
      `WITH link AS (
         INSERT INTO email_tokens (user_id, id_hash, expires_at)
         SELECT id, $2::bytea, now() + interval '1 hour' FROM users WHERE email = $1 AND verified_at IS NOT NULL AND deleted_at IS NULL
         ON CONFLICT (user_id) DO UPDATE SET id_hash = excluded.id_hash, expires_at = excluded.expires_at RETURNING user_id
       )
       INSERT INTO audit_log (user_id, action, request_id) SELECT user_id, 'password.reset_request', $3 FROM link`,
      [input.email, sha256(token), c.get("requestId")],
    );
    if (made.rowCount) send(c, mail.sendReset(input.email, `${origin()}/?reset=${token}`));
    return c.json({ message: "If that email has an account, we sent a link to set a new password" }, 202);
  })
  .post("/reset", perIp("reset", 10), async (c) => {
    const input = await body(c, z.strictObject({ token: z.string().min(1).max(100), password: attempt }));
    const expired = () => new Problem(401, "That reset link is used or expired. Ask for a new one");
    const found = await pool.query<{ id: string; email: string; name: string }>(
      `SELECT u.id, u.email, u.name FROM email_tokens t JOIN users u ON u.id = t.user_id
        WHERE t.id_hash = $1 AND t.expires_at > now() AND u.verified_at IS NOT NULL AND u.deleted_at IS NULL`,
      [sha256(input.token)],
    );
    const user = found.rows[0];
    if (!user) throw expired();
    requireStrong(input.password, user.email, user.name); // before the token is spent, so the person can retry
    const hash = await hashPassword(input.password);
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      const used = await db.query("DELETE FROM email_tokens WHERE user_id = $1 AND id_hash = $2", [user.id, sha256(input.token)]);
      if (!used.rowCount) throw expired();
      await db.query("UPDATE user_credentials SET password_hash = $2 WHERE user_id = $1", [user.id, hash]);
      // passkeys first: a passkey sign-in under way finishes before this, so the next line ends its session too
      await db.query("DELETE FROM passkeys WHERE user_id = $1", [user.id]); // whoever took the account may have added one
      await db.query("DELETE FROM sessions WHERE user_id = $1", [user.id]); // signs out every device
      await audit(db, user.id, "password.reset", c.get("requestId"));
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
    return c.json({ message: "Password changed. Sign in with the new one" });
  })
  .post("/logout", requireUser, async (c) => {
    await audited(c.get("userId"), "session.end", c.get("requestId"), "DELETE FROM sessions WHERE id_hash = $1", [sha256(sessionToken(c)!)]);
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  })
  .get("/me", requireUser, async (c) => {
    const found = await pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [c.get("userId")]);
    return c.json({ name: found.rows[0]?.name ?? "" });
  });

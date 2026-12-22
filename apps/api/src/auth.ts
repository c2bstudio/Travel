import { argon2, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { pool } from "./db";
import { body, limit, perIp, Problem, type Env } from "./http";
import { mail } from "./mail";

const derive = promisify(argon2);
const PARAMS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 }; // OWASP argon2id minimum
const SESSION_DAYS = 7;
const IDLE = "24 hours";
const COOKIE = "__Host-sid";

export const sha256 = (s: string) => createHash("sha256").update(s).digest();

async function hashPassword(password: string, salt = randomBytes(16)): Promise<string> {
  const tag = await derive("argon2id", { ...PARAMS, message: password, nonce: salt });
  return `${salt.toString("base64")}.${tag.toString("base64")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = "", tag = ""] = stored.split(".");
  const actual = (await hashPassword(password, Buffer.from(salt, "base64"))).split(".")[1]!;
  return actual.length === tag.length && timingSafeEqual(Buffer.from(actual), Buffer.from(tag));
}

// Verified against when the email is unknown, so both failures take the same time.
const DUMMY = hashPassword(randomBytes(16).toString("hex"));

async function startSession(c: Context<Env>, userId: string) {
  const old = getCookie(c, COOKIE);
  if (old) await pool.query("DELETE FROM sessions WHERE id_hash = $1", [sha256(old)]);
  await pool.query("DELETE FROM sessions WHERE user_id = $1 AND expires_at < now()", [userId]);
  const token = randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO sessions (id_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))", [
    sha256(token), userId, SESSION_DAYS,
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400 });
}

export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  const token = getCookie(c, COOKIE);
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
const Signup = z.strictObject({ email, password, name: z.string().trim().min(1).max(60) });
const Login = z.strictObject({ email, password });

type Account = { id: string; name: string; password_hash: string; verified: boolean };

async function account(address: string) {
  const found = await pool.query<Account>(
    "SELECT u.id, u.name, p.password_hash, u.verified_at IS NOT NULL AS verified FROM users u JOIN user_credentials p ON p.user_id = u.id WHERE u.email = $1 AND u.deleted_at IS NULL",
    [address],
  );
  return found.rows[0];
}

export const auth = new Hono<Env>()
  // The answer is the same whether or not the email is already registered.
  .post("/signup", perIp("signup", 5), async (c) => {
    const input = await body(c, Signup);
    limit(`signup:${input.email}`, 3, 5 * 60_000);
    const hash = await hashPassword(input.password);
    const token = randomBytes(32).toString("base64url");
    const db = await pool.connect();
    let id: string | undefined;
    try {
      await db.query("BEGIN");
      // an unverified account can be claimed again; a verified one is left alone
      const made = await db.query<{ id: string }>(
        `INSERT INTO users (email, name) VALUES ($1, $2)
         ON CONFLICT (email) DO UPDATE SET name = excluded.name WHERE users.verified_at IS NULL RETURNING id`,
        [input.email, input.name],
      );
      id = made.rows[0]?.id;
      if (id) {
        await db.query(
          "INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET password_hash = excluded.password_hash",
          [id, hash],
        );
        await db.query(
          `INSERT INTO email_tokens (user_id, id_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')
           ON CONFLICT (user_id) DO UPDATE SET id_hash = excluded.id_hash, expires_at = excluded.expires_at`,
          [id, sha256(token)],
        );
      }
      await db.query("COMMIT");
    } catch (e) {
      await db.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      db.release();
    }
    // not awaited and never rethrown: a mail failure must not make new and registered emails answer differently
    if (id) {
      mail.sendVerification(input.email, `${process.env.APP_ORIGIN ?? "http://localhost:8787"}/?verify=${token}`)
        .catch((e: Error) => console.error(JSON.stringify({ requestId: c.get("requestId"), error: `verification mail: ${e.message}` })));
    }
    return c.json({ message: "Check your email for a link to finish creating the account" }, 202);
  })
  // Needs the password too, so a link sent for someone else's signup cannot be used by clicking it.
  .post("/verify", perIp("verify", 10), async (c) => {
    const input = await body(c, z.strictObject({ token: z.string().min(20).max(100), password }));
    const found = await pool.query<Account>(
      `SELECT u.id, u.name, p.password_hash, false AS verified FROM email_tokens t
         JOIN users u ON u.id = t.user_id JOIN user_credentials p ON p.user_id = u.id
        WHERE t.id_hash = $1 AND t.expires_at > now()`,
      [sha256(input.token)],
    );
    const user = found.rows[0];
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await DUMMY));
    if (!user || !ok) throw new Problem(401, "That link or password is not right");
    const used = await pool.query("DELETE FROM email_tokens WHERE user_id = $1 AND id_hash = $2", [user.id, sha256(input.token)]);
    if (!used.rowCount) throw new Problem(401, "That link or password is not right");
    await pool.query("UPDATE users SET verified_at = now() WHERE id = $1", [user.id]);
    await startSession(c, user.id);
    return c.json({ name: user.name });
  })
  .post("/login", perIp("login", 10), async (c) => {
    const input = await body(c, Login);
    limit(`login:${input.email}`, 10, 5 * 60_000);
    const user = await account(input.email);
    const ok = await verifyPassword(input.password, user?.password_hash ?? (await DUMMY));
    if (!user || !ok || !user.verified) throw new Problem(401, "Wrong email or password");
    await startSession(c, user.id);
    return c.json({ name: user.name });
  })
  .post("/logout", requireUser, async (c) => {
    await pool.query("DELETE FROM sessions WHERE id_hash = $1", [sha256(getCookie(c, COOKIE)!)]);
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  })
  .get("/me", requireUser, async (c) => {
    const found = await pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [c.get("userId")]);
    return c.json({ name: found.rows[0]?.name ?? "" });
  });

import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { z } from "zod";
import { passwordProblem } from "../public/password.js";
import { COOKIE, hashPassword, requireUser, sessionToken, sha256, verifyPassword } from "./auth";
import { inTransaction, pool } from "./db";
import { body, limit, Problem, type Env } from "./http";

const secret = z.string().min(1).max(200);

/** The signed-in person's row, after checking the password they typed again. */
async function confirm(userId: string, password: string) {
  limit(`reauth:${userId}`, 5, 5 * 60_000);
  const found = await pool.query<{ email: string; name: string; password_hash: string }>(
    "SELECT u.email, u.name, p.password_hash FROM users u JOIN user_credentials p ON p.user_id = u.id WHERE u.id = $1",
    [userId],
  );
  const me = found.rows[0];
  // 403, not 401: a mistyped password must not look like a lost session
  if (!me || !(await verifyPassword(password, me.password_hash))) throw new Problem(403, "Your current password is incorrect");
  return me;
}

export const account = new Hono<Env>()
  .use(requireUser)
  .post("/password", async (c) => {
    const input = await body(c, z.strictObject({ current: secret, password: secret }));
    const userId = c.get("userId");
    const me = await confirm(userId, input.current);
    const why = passwordProblem(input.password, me.email, me.name);
    if (why) throw new Problem(400, why);
    const hash = await hashPassword(input.password);
    // all or nothing: a new password with old sessions still alive would be worse than no change
    await inTransaction(async (db) => {
      await db.query("UPDATE user_credentials SET password_hash = $2 WHERE user_id = $1", [userId, hash]);
      // every other device signs in again; a pending reset link stops working
      await db.query("DELETE FROM sessions WHERE user_id = $1 AND id_hash <> $2", [userId, sha256(sessionToken(c)!)]);
      await db.query("DELETE FROM email_tokens WHERE user_id = $1", [userId]);
    });
    return c.body(null, 204);
  })
  .post("/sign-out-everywhere", async (c) => {
    await pool.query("DELETE FROM sessions WHERE user_id = $1", [c.get("userId")]);
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  })
  // Erases the person. Shared bills stay, because other people's balances depend on them.
  .post("/delete", async (c) => {
    const input = await body(c, z.strictObject({ password: secret }));
    const userId = c.get("userId");
    await confirm(userId, input.password);
    await inTransaction(async (db) => {
      // join_trip locks the trip row too, so nobody can join between choosing an heir and deleting
      await db.query("SELECT id FROM trips WHERE owner_id = $1 FOR UPDATE", [userId]);
      // a trip with another account holder passes to the one who joined first; otherwise it goes
      await db.query(
        `WITH heir AS (
           SELECT DISTINCT ON (t.id) t.id AS trip_id, m.id AS member_id, m.user_id
             FROM trips t JOIN trip_members m ON m.trip_id = t.id AND m.user_id IS NOT NULL AND m.user_id <> $1
            WHERE t.owner_id = $1 ORDER BY t.id, m.joined_at, m.id
         ), promoted AS (
           UPDATE trip_members m SET role = 'owner' FROM heir WHERE m.id = heir.member_id
         )
         UPDATE trips t SET owner_id = heir.user_id, invite_hash = NULL, invite_expires = NULL FROM heir WHERE t.id = heir.trip_id`,
        [userId],
      );
      await db.query("DELETE FROM trips WHERE owner_id = $1", [userId]);
      await db.query("UPDATE trip_members SET display_name = 'Former member', upi_id = NULL, role = 'member' WHERE user_id = $1", [userId]);
      await db.query("DELETE FROM users WHERE id = $1", [userId]);
    });
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  });

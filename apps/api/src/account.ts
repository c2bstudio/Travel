import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import { z } from "zod";
import { passwordProblem } from "../public/password.js";
import { COOKIE, hashPassword, IDLE, requireUser, sessionToken, sha256, verifyPassword } from "./auth";
import { audit, audited, inTransaction, pool, type Db } from "./db";
import { body, limit, Problem, type Env } from "./http";

const secret = z.string().min(1).max(200);

/** The signed-in person's row, after checking the password they typed again. */
export async function confirm(userId: string, password: string) {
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

/** The password may have been reset since it was checked, so the change holds the row and looks again. */
async function stillProven(db: Db, userId: string, hash: string) {
  const held = await db.query("SELECT 1 FROM user_credentials WHERE user_id = $1 AND password_hash = $2 FOR UPDATE", [userId, hash]);
  if (!held.rowCount) throw new Problem(403, "Your current password is incorrect");
}

/** Removes a person inside the caller's transaction. Also repeated on a restored backup (after-restore.ts). */
export async function erase(db: Db, userId: string) {
  // Rows first, then the trip locks: the order join_trip takes them in. The row lock keeps others from joining, and
  // still lets a bill or guest being saved reference the trip. The trip lock keeps the chosen heir from being removed.
  // Every trip they are in, not only their own: the owner may be handing one to them at this moment.
  const mine = await db.query<{ id: string }>(
    "SELECT id FROM trips WHERE owner_id = $1 OR id IN (SELECT trip_id FROM trip_members WHERE user_id = $1) ORDER BY id FOR NO KEY UPDATE",
    [userId],
  );
  await db.query("SELECT pg_advisory_xact_lock(hashtext(id)) FROM unnest($1::text[]) WITH ORDINALITY AS t(id, n) ORDER BY n", [mine.rows.map((r) => r.id)]);
  // a trip with another account holder passes to the one who joined first; otherwise it goes
  await db.query(
    `WITH heir AS (
       SELECT DISTINCT ON (t.id) t.id AS trip_id, m.id AS member_id, m.user_id
         FROM trips t JOIN trip_members m ON m.trip_id = t.id AND m.user_id IS NOT NULL AND m.user_id <> $1
        WHERE t.owner_id = $1 AND t.deleted_at IS NULL ORDER BY t.id, m.joined_at, m.id
     ), promoted AS (
       UPDATE trip_members m SET role = 'owner' FROM heir WHERE m.id = heir.member_id
     )
     UPDATE trips t SET owner_id = heir.user_id, invite_hash = NULL, invite_expires = NULL FROM heir WHERE t.id = heir.trip_id`,
    [userId],
  );
  await db.query("DELETE FROM trips WHERE owner_id = $1", [userId]);
  await db.query("UPDATE trip_members SET display_name = 'Former member', upi_id = NULL, role = 'member' WHERE user_id = $1", [userId]);
  await db.query("DELETE FROM users WHERE id = $1", [userId]);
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
      await stillProven(db, userId, me.password_hash);
      await db.query("UPDATE user_credentials SET password_hash = $2 WHERE user_id = $1", [userId, hash]);
      // every other device signs in again; a pending reset link stops working
      await db.query("DELETE FROM sessions WHERE user_id = $1 AND id_hash <> $2", [userId, sha256(sessionToken(c)!)]);
      await db.query("DELETE FROM email_tokens WHERE user_id = $1", [userId]);
      await audit(db, userId, "password.change", c.get("requestId"));
    });
    return c.body(null, 204);
  })
  // the phone's button: every session but the one asking
  .post("/sign-out-others", async (c) => {
    await audited(c.get("userId"), "session.end_others", c.get("requestId"), "DELETE FROM sessions WHERE user_id = $1 AND id_hash <> $2", [c.get("userId"), sha256(sessionToken(c)!)]);
    return c.body(null, 204);
  })
  .post("/sign-out-everywhere", async (c) => {
    await audited(c.get("userId"), "session.end_all", c.get("requestId"), "DELETE FROM sessions WHERE user_id = $1", [c.get("userId")]);
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  })
  .get("/sessions", async (c) => {
    const found = await pool.query(
      `SELECT id, client, last_seen_at AS "lastSeenAt", id_hash = $3 AS current FROM sessions
        WHERE user_id = $1 AND expires_at > now() AND last_seen_at > now() - $2::interval ORDER BY last_seen_at DESC LIMIT 50`,
      [c.get("userId"), IDLE, sha256(sessionToken(c)!)],
    );
    return c.json({ sessions: found.rows });
  })
  // only your own rows match, and removing one that is already gone is not an error
  .delete("/sessions/:id", async (c) => {
    const id = z.uuid().safeParse(c.req.param("id"));
    if (!id.success) throw new Problem(400, "Check the values sent");
    await audited(c.get("userId"), "session.remove", c.get("requestId"), "DELETE FROM sessions WHERE id = $1 AND user_id = $2", [id.data, c.get("userId")], id.data);
    return c.body(null, 204);
  })
  // Everything kept about the person, in one file they can keep. Other people's details are left out.
  // The phone asks with a POST, so the answer can be sealed.
  .on(["GET", "POST"], "/export", async (c) => {
    const userId = c.get("userId");
    limit(`export:${userId}`, 5, 60 * 60_000);
    const rows = async (sql: string) => (await pool.query(sql, [userId])).rows;
    await audit(pool, userId, "account.export", c.get("requestId"));
    const out = {
      exportedAt: new Date().toISOString(),
      account: (await rows("SELECT name, email, home_currency, created_at, terms_accepted_at FROM users WHERE id = $1"))[0],
      preferences: (await rows("SELECT traveller, interests, budget, transport FROM user_preferences WHERE user_id = $1"))[0] ?? null,
      savedPlaces: await rows("SELECT p.name, p.category, s.created_at, s.deleted_at FROM saved_places s JOIN places p ON p.id = s.place_id WHERE s.user_id = $1"),
      reviews: await rows("SELECT p.name AS place, r.rating, r.body, r.created_at, r.deleted_at FROM reviews r JOIN places p ON p.id = r.place_id WHERE r.user_id = $1"),
      reports: await rows("SELECT review_id, reason, created_at FROM review_reports WHERE user_id = $1"),
      trips: await rows("SELECT t.name, m.role, m.display_name, m.upi_id, m.joined_at, t.deleted_at FROM trip_members m JOIN trips t ON t.id = m.trip_id WHERE m.user_id = $1"),
      payments: await rows("SELECT t.name AS trip, CASE WHEN m.id = s.from_member THEN 'paid' ELSE 'received' END AS direction, s.base_amount_minor, s.created_at FROM settlements s JOIN trip_members m ON m.id IN (s.from_member, s.to_member) JOIN trips t ON t.id = s.trip_id WHERE m.user_id = $1 ORDER BY s.created_at"),
      passkeys: await rows("SELECT name, created_at, last_used_at FROM passkeys WHERE user_id = $1"),
      activity: await rows("SELECT action, at FROM audit_log WHERE user_id = $1 ORDER BY at DESC"),
      plans: await rows("SELECT t.name AS trip, p.name AS place, i.day_index + 1 AS day, i.visit_time, i.note, i.deleted_at FROM trip_items i JOIN trip_members m ON m.trip_id = i.trip_id AND m.user_id = $1 JOIN trips t ON t.id = i.trip_id JOIN places p ON p.id = i.place_id"),
      expensesPaid: await rows("SELECT t.name AS trip, e.title, e.base_amount_minor, e.created_at FROM expenses e JOIN trip_members m ON m.id = e.paid_by JOIN trips t ON t.id = e.trip_id WHERE m.user_id = $1"),
      expenseShares: await rows("SELECT t.name AS trip, e.title, s.base_share_minor FROM expense_splits s JOIN trip_members m ON m.id = s.member_id JOIN expenses e ON e.id = s.expense_id JOIN trips t ON t.id = e.trip_id WHERE m.user_id = $1"),
    };
    c.header("content-disposition", 'attachment; filename="trailmate-my-data.json"');
    c.header("cache-control", "no-store");
    return c.json(out);
  })
  // Erases the person. Shared bills stay, because other people's balances depend on them.
  .post("/delete", async (c) => {
    const input = await body(c, z.strictObject({ password: secret }));
    const userId = c.get("userId");
    const me = await confirm(userId, input.password);
    await inTransaction(async (db) => {
      await stillProven(db, userId, me.password_hash);
      await erase(db, userId);
      await audit(db, userId, "account.delete", c.get("requestId")); // the log outlives the account
    });
    deleteCookie(c, COOKIE, { path: "/", secure: true });
    return c.body(null, 204);
  });

// Run on a restored copy before it goes live (deploy/after-restore.sh). A backup brings back what was revoked after it
// was made: DATABASE_URL is the copy, LIVE_DATABASE_URL the database in use, whose log says what to revoke again.
import pg from "pg";
import { erase } from "./account";
import { inTransaction, pool, type Db } from "./db";

/** Has the shape of a password hash and matches no password, so "forgot password" still replaces it. */
const NO_PASSWORD = "AAAAAAAAAAAAAAAAAAAAAA==.";

type Revocation = { user_id: string; action: string; target: string | null; request_id: string | null; at: Date };
export type Live = { passwords: { user_id: string; password_hash: string }[]; revocations: Revocation[] };

export async function readLive(url: string, keepPasswords: boolean): Promise<Live> {
  const live = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 8000 });
  try {
    const passwords = keepPasswords ? (await live.query("SELECT user_id, password_hash FROM user_credentials")).rows : [];
    const revocations = (await live.query<Revocation>(
      "SELECT user_id, action, target, request_id, at FROM audit_log WHERE action IN ('account.delete', 'trip.delete', 'trip.member.remove') ORDER BY id",
    )).rows;
    return { passwords, revocations };
  } finally {
    await live.end();
  }
}

/** Removes the member as the app did. Where this copy has bills in their name, they stay listed but lose access. */
async function removeMember(db: Db, id: string | null, deleted: string[]) {
  await db.query("SAVEPOINT removal");
  try {
    await db.query("UPDATE trip_items SET added_by = NULL WHERE added_by = $1", [id]);
    await db.query("DELETE FROM trip_members WHERE id = $1 AND role <> 'owner'", [id]);
    await db.query("SET CONSTRAINTS ALL IMMEDIATE"); // the ledger's keys are deferred: check them now, not at commit
    await db.query("SET CONSTRAINTS ALL DEFERRED");
  } catch (e) {
    if ((e as { code?: string }).code !== "23503") throw e;
    await db.query("ROLLBACK TO SAVEPOINT removal");
    // someone who later deleted their account loses the name here: unlinked, the erasure would no longer find them
    await db.query(
      `UPDATE trip_members SET display_name = CASE WHEN user_id = ANY($2::uuid[]) THEN 'Former member' ELSE display_name END,
         user_id = NULL, upi_id = NULL WHERE id = $1 AND role <> 'owner'`,
      [id, deleted],
    );
  }
  await db.query("RELEASE SAVEPOINT removal");
}

/** Signs everyone out, keeps only passwords the live database has, and repeats each removal and deletion in its log. */
export async function afterRestore(live: Live) {
  await inTransaction(async (db) => {
    await db.query("SET LOCAL statement_timeout = 0"); // whole tables: the API's five seconds is for requests
    await db.query("DELETE FROM sessions");
    await db.query("DELETE FROM email_tokens");
    await db.query("DELETE FROM webauthn_challenges");
    await db.query("DELETE FROM passkeys");
    await db.query("UPDATE trips SET invite_hash = NULL, invite_expires = NULL");
    await db.query("UPDATE user_credentials SET password_hash = $1", [NO_PASSWORD]);
    await db.query(
      "UPDATE user_credentials c SET password_hash = k.password_hash FROM unnest($1::uuid[], $2::text[]) AS k(user_id, password_hash) WHERE c.user_id = k.user_id",
      [live.passwords.map((p) => p.user_id), live.passwords.map((p) => p.password_hash)],
    );
    const deleted = live.revocations.filter((r) => r.action === "account.delete").map((r) => r.user_id);
    for (const r of live.revocations) {
      if (r.action === "account.delete") await erase(db, r.user_id);
      else if (r.action === "trip.delete") await db.query("UPDATE trips SET deleted_at = $2 WHERE id = $1 AND deleted_at IS NULL", [r.target, r.at]);
      else await removeMember(db, r.target, deleted);
      // the record goes along, so a later restore from the same backup still knows
      await db.query(
        `INSERT INTO audit_log (user_id, action, target, request_id, at) SELECT $1::uuid, $2::text, $3::text, $4::text, $5::timestamptz
          WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE user_id = $1 AND action = $2 AND target IS NOT DISTINCT FROM $3)`,
        [r.user_id, r.action, r.target, r.request_id, r.at],
      );
    }
  });
}

if (process.argv[1]?.endsWith("after-restore.ts")) {
  // "none": the live passwords cannot be trusted (a break-in), and the live database may not even answer
  const keep = process.argv[2] !== "none";
  const live = await readLive(process.env.LIVE_DATABASE_URL ?? "", keep).catch((e: Error) => {
    if (keep) throw e;
    console.warn(`the live database could not be read (${e.message}): no removal or deletion is repeated`);
    return { passwords: [], revocations: [] };
  });
  await afterRestore(live);
  console.log(`restored copy cleaned: ${live.passwords.length} passwords kept, ${live.revocations.length} removals and deletions repeated`);
  await pool.end();
}

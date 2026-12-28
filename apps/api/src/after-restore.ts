// Run on a restored copy before it goes live (deploy/after-restore.sh). A backup brings back what was revoked after it
// was made: DATABASE_URL is the copy, LIVE_DATABASE_URL the database in use, whose log says what to revoke again.
import { createHash } from "node:crypto";
import pg from "pg";
import { erase } from "./account";
import { inTransaction, pool, type Db } from "./db";

/** Has the shape of a password hash and matches no password, so "forgot password" still replaces it. */
const NO_PASSWORD = "AAAAAAAAAAAAAAAAAAAAAA==.";

type Revocation = { user_id: string; action: string; target: string | null; request_id: string | null; at: Date };
/** Who holds each trip now, with their rows as they are: an heir may have signed up or joined after the backup. */
type Owner = { trip_id: string; user: { id: string; email: string; verified_at: string | null }; member: object; password_hash: string | null };
export type Live = { passwords: { user_id: string; password_hash: string; verified_at: Date | null }[]; revocations: Revocation[]; owners: Owner[] };

export async function readLive(url: string, keepPasswords: boolean): Promise<Live> {
  const live = new pg.Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 8000 });
  try {
    const passwords = keepPasswords ? (await live.query("SELECT c.user_id, c.password_hash, u.verified_at FROM user_credentials c JOIN users u ON u.id = c.user_id")).rows : [];
    const revocations = (await live.query<Revocation>(
      "SELECT user_id, action, target, request_id, at FROM audit_log WHERE action IN ('account.delete', 'trip.delete', 'trip.member.remove') ORDER BY id",
    )).rows;
    const owners = !revocations.some((r) => r.action === "account.delete") ? [] : (await live.query<Owner>(
      `SELECT t.id AS trip_id, to_jsonb(u) AS "user", to_jsonb(m) AS member, CASE WHEN $1::boolean THEN p.password_hash END AS password_hash
         FROM trips t JOIN users u ON u.id = t.owner_id JOIN trip_members m ON m.trip_id = t.id AND m.user_id = u.id
         LEFT JOIN user_credentials p ON p.user_id = u.id ORDER BY t.id`,
      [keepPasswords],
    )).rows;
    return { passwords, revocations, owners };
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

/** The live database passed these trips on when their owner left. Recomputing it here could miss the heir and delete the trip. */
async function handOver(db: Db, leaving: string, owners: Owner[]) {
  const held = await db.query<{ id: string }>("SELECT id FROM trips WHERE owner_id = $1 FOR NO KEY UPDATE", [leaving]);
  for (const { id } of held.rows) {
    const heir = owners.find((o) => o.trip_id === id && o.user.id !== leaving);
    if (!heir) continue;
    // the live database gave this address to the heir, so whoever holds it in the copy was deleted since
    await db.query("UPDATE users SET email = id::text || '@gone.invalid' WHERE email = $1 AND id <> $2", [heir.user.email, heir.user.id]);
    await db.query("INSERT INTO users SELECT * FROM jsonb_populate_record(NULL::users, $1) ON CONFLICT (id) DO NOTHING", [heir.user]);
    await db.query("INSERT INTO user_credentials (user_id, password_hash) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", [heir.user.id, heir.password_hash ?? NO_PASSWORD]);
    // the heir may already be in the copy, from before they confirmed their address
    await db.query("UPDATE users SET verified_at = COALESCE(verified_at, $2::timestamptz) WHERE id = $1", [heir.user.id, heir.user.verified_at]);
    await db.query("UPDATE trip_members SET role = 'member' WHERE trip_id = $1 AND user_id = $2", [id, leaving]);
    await db.query("INSERT INTO trip_members SELECT * FROM jsonb_populate_record(NULL::trip_members, $1) ON CONFLICT DO NOTHING", [heir.member]);
    // no payment address comes along: it may be one they have since removed, and nobody was shown it
    await db.query("UPDATE trip_members SET role = 'owner', upi_id = NULL WHERE trip_id = $1 AND user_id = $2", [id, heir.user.id]);
    await db.query("UPDATE trips SET owner_id = $2 WHERE id = $1", [id, heir.user.id]);
    console.log(`trip ${id} passes to user ${heir.user.id}, as in the live database`);
  }
}

/** Every trip of this copy the replay would take from its owner, so a person can check before it does. */
export async function handovers(live: Live) {
  const deleted = live.revocations.filter((r) => r.action === "account.delete").map((r) => r.user_id);
  const held = await pool.query<{ id: string; owner_id: string }>("SELECT id, owner_id FROM trips WHERE owner_id = ANY($1::uuid[]) ORDER BY id", [deleted]);
  return held.rows.map(({ id, owner_id }) => {
    const heir = live.owners.find((o) => o.trip_id === id && o.user.id !== owner_id);
    return { trip: id, to: heir?.user.id ?? null, email: heir?.user.email ?? null }; // null: erase() decides, from this copy
  });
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
    // confirmed since the backup: the link that would confirm it again is gone, and unconfirmed accounts are purged
    await db.query(
      "UPDATE users u SET verified_at = k.verified_at FROM unnest($1::uuid[], $2::timestamptz[]) AS k(user_id, verified_at) WHERE u.id = k.user_id AND u.verified_at IS NULL",
      [live.passwords.map((p) => p.user_id), live.passwords.map((p) => p.verified_at)],
    );
    const deleted = live.revocations.filter((r) => r.action === "account.delete").map((r) => r.user_id);
    for (const r of live.revocations) {
      if (r.action === "account.delete") {
        await handOver(db, r.user_id, live.owners);
        await erase(db, r.user_id);
      } else if (r.action === "trip.delete") await db.query("UPDATE trips SET deleted_at = $2 WHERE id = $1 AND deleted_at IS NULL", [r.target, r.at]);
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
  // "none": the live database cannot be trusted (a break-in) and may not even answer. Its passwords are not kept, and
  // its log could have been written by the intruder: what it says to remove is listed, and done only when run again
  // with the code printed under the list, which no longer matches if anything in it changed.
  const keep = process.argv[2] !== "none";
  const approved = process.argv[3] ?? "";
  const live = await readLive(process.env.LIVE_DATABASE_URL ?? "", keep).catch((e: Error) => {
    if (keep || approved) throw e;
    console.warn(`the live database could not be read (${e.message}): no removal or deletion is repeated`);
    return { passwords: [], revocations: [], owners: [] };
  });
  const code = createHash("sha256").update(JSON.stringify([live.revocations, live.owners])).digest("hex").slice(0, 12);
  const replay = keep || approved === code;
  await afterRestore(replay ? live : { ...live, revocations: [] });
  console.log(`restored copy cleaned: ${live.passwords.length} passwords kept, ${replay ? live.revocations.length : 0} removals and deletions repeated`);
  if (!replay) {
    for (const r of live.revocations) console.log(`NOT applied: ${r.at.toISOString()} ${r.action} ${r.target ?? ""} by user ${r.user_id}`);
    for (const h of await handovers(live)) console.log(`NOT applied: trip ${h.trip} ${h.to ? `passes to user ${h.to} (${h.email})` : "is not in the live database: the next member in the backup gets it, or it is deleted"}`);
    console.log(`check the list, then to apply it run: sh after-restore.sh none ${code}`);
    process.exitCode = 2; // stops the commands that would put the copy live
  }
  await pool.end();
}

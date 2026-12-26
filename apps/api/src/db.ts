import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

export const pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 8000, idleTimeoutMillis: 10 * 60_000, statement_timeout: 5000 });
pool.on("error", (e) => console.error("idle database connection failed:", e.message));

export type Db = pg.PoolClient;

/** Runs `fn` in one transaction as the restricted role, so row-level security limits it to this user's rows. */
/** `snapshot` makes every read in `fn` see the database at one moment, for figures worked out from several queries. */
export async function asUser<T>(userId: string, fn: (db: Db) => Promise<T>, { snapshot = false } = {}): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query(snapshot ? "BEGIN ISOLATION LEVEL REPEATABLE READ" : "BEGIN");
    await db.query("SET LOCAL ROLE trailmate_app");
    await db.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    const out = await fn(db);
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

/** Runs `fn` in one transaction on the service connection, which row-level security does not limit. */
export async function inTransaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const out = await fn(db);
    await db.query("COMMIT");
    return out;
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    db.release();
  }
}

/** One line in the audit log: who did what and in which request, never the values. */
export const audit = (db: pg.Pool | Db, userId: string, action: string, requestId: string, target: string | null = null) =>
  db.query("INSERT INTO audit_log (user_id, action, target, request_id) VALUES ($1, $2, $3, $4)", [userId, action, target, requestId]);

/** Makes one change and logs it in the same transaction. Nothing changed, nothing logged. */
export const audited = (userId: string, action: string, requestId: string, sql: string, params: unknown[], target: string | null = null) =>
  inTransaction(async (db) => {
    const rows = (await db.query(sql, params)).rowCount ?? 0;
    if (rows) await audit(db, userId, action, requestId, target);
    return rows;
  });

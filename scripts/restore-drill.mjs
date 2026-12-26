// Backs up the development database, restores it into a new one and compares the row counts.
// Usage: npm run drill:restore   (needs `npm run db:up` first; touches nothing in the source database)
import { spawn, spawnSync } from "node:child_process";

const source = "tm-dev-db";
const copy = `tm-restore-${process.pid}`;
const run = (args, input) => {
  const r = spawnSync("docker", args, { input, maxBuffer: 1024 ** 3 });
  if (r.status !== 0) throw new Error(`docker ${args[0]} ${args[1]} failed: ${r.stderr}`);
  return r.stdout;
};
const counts = (name, database = "postgres", snapshot = "") => {
  const tables = run(["exec", name, "psql", "-U", "postgres", "-d", database, "-tAc", "SELECT schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN ('public', 'auth') ORDER BY 1"]).toString().split("\n").filter(Boolean);
  const sql = tables.map((t) => `SELECT '${t}', count(*) FROM ${t};`).join("\n"); // names come from pg_tables, not from anyone
  const at = snapshot ? `BEGIN ISOLATION LEVEL REPEATABLE READ;\nSET TRANSACTION SNAPSHOT '${snapshot}';\n` : ""; // the id comes from Postgres
  return run(["exec", "-i", name, "psql", "-U", "postgres", "-d", database, "-tAq"], at + sql).toString().trim();
};

const started = Date.now();
let passed;
// The count and the dump read one snapshot, so writes made meanwhile cannot make them differ.
const holder = spawn("docker", ["exec", "-i", source, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "-tAq"]);
holder.stdin.write("BEGIN ISOLATION LEVEL REPEATABLE READ;\nSELECT pg_export_snapshot();\n");
const snapshot = await new Promise((done, failed) => {
  let said = ""; // a line can arrive in pieces
  holder.stdout.on("data", (data) => {
    said += data;
    if (said.includes("\n")) done(said.split("\n")[0].trim());
  });
  holder.once("close", () => failed(new Error("could not take a snapshot of the source database")));
});
let before, backup;
try {
  before = counts(source, "postgres", snapshot);
  backup = run(["exec", source, "pg_dump", "-U", "postgres", "-Fc", `--snapshot=${snapshot}`, "postgres"]);
} finally {
  holder.stdin.end(); // ends the transaction that kept the snapshot
  // waited for: the blocking commands below would otherwise keep the end of input from reaching it
  if (holder.exitCode === null) await new Promise((done) => holder.once("close", done));
}
try {
  run(["run", "-d", "--name", copy, "-e", "POSTGRES_PASSWORD=drill", "postgis/postgis:17-3.5"]);
  // the image restarts once while setting itself up: only an answer over TCP means it is ready
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    ready = spawnSync("docker", ["exec", copy, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-q"]).status === 0;
    if (!ready) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1000)"]);
  }
  if (!ready) throw new Error("the new database did not start");
  // a dump holds no roles: the app's role must exist before its grants can be restored
  run(["exec", copy, "psql", "-U", "postgres", "-qc", "CREATE ROLE trailmate_app NOLOGIN"]);
  run(["exec", copy, "createdb", "-U", "postgres", "-T", "template0", "restored"]);
  run(["exec", "-i", copy, "pg_restore", "-U", "postgres", "-d", "restored", "--exit-on-error"], backup);
  const after = counts(copy, "restored");
  console.log(after);
  if (after !== before) throw new Error(`row counts differ.\nbefore:\n${before}`);
  passed = `restore drill passed: ${(backup.length / 1_048_576).toFixed(1)} MB, ${Math.round((Date.now() - started) / 1000)} s, ${new Date().toISOString()}`;
} finally {
  const removed = spawnSync("docker", ["rm", "-fv", copy]);
  if (removed.status !== 0) {
    console.error(`could not remove ${copy}: ${removed.stderr}`);
    process.exitCode = 1;
    passed = undefined;
  }
}
if (passed) console.log(passed);

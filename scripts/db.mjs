// Local Postgres for development and API tests. Needs Docker. Usage: node scripts/db.mjs dev|test
// dev: keeps a container on 127.0.0.1:5433 and writes DATABASE_URL to .env.
// test: uses DATABASE_URL if already set (CI), otherwise a throwaway container, then runs the API tests.
import { spawnSync, execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const mode = process.argv[2];
if (mode !== "dev" && mode !== "test") throw new Error("usage: node scripts/db.mjs dev|test");
const image = "postgis/postgis:17-3.5";
const name = mode === "dev" ? "tm-dev-db" : `tm-api-test-${process.pid}`;
const publish = mode === "dev" ? "127.0.0.1:5433:5432" : "127.0.0.1::5432"; // tests take any free port
const docker = (args, input) => spawnSync("docker", args, { encoding: "utf8", input });
const sleep = () => spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1000)"]);

function start(password) {
  const exists = docker(["ps", "-aq", "-f", `name=^${name}$`]).stdout.trim();
  const res = exists
    ? docker(["start", name])
    : docker(["run", "-d", "--name", name, "-p", publish, "-e", "POSTGRES_PASSWORD", image]);
  if (res.status !== 0) throw new Error(`docker failed: ${res.stderr}`);
  let ready = false;
  for (let i = 0; i < 60 && !ready; i++) {
    ready = docker(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-q"]).status === 0;
    if (!ready) sleep();
  }
  if (!ready) {
    if (!exists) docker(["rm", "-fv", name]); // a half-made database must not be reused
    throw new Error(`database in ${name} did not become ready`);
  }
  // migrations are written to run again safely, so an existing database picks up new ones here
  const migrations = readdirSync("db/migrations").sort().map((f) => `db/migrations/${f}`);
  // One transaction: an older file redefines views and functions that a newer one tightens, and nobody may see the
  // in-between, also when a start is interrupted.
  const files = exists ? migrations : ["db/schema.sql", "db/app-role.sql", ...migrations];
  const sql = files.map((file) => `\\echo ${file}\n${readFileSync(file, "utf8")}`).join("\n");
  const r = docker(["exec", "-i", name, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-q"], sql);
  if (r.status !== 0) {
    if (!exists) docker(["rm", "-fv", name]);
    throw new Error(`database setup failed after ${r.stdout.trim().split("\n").at(-1)}: ${r.stderr}`);
  }
  const address = docker(["port", name, "5432/tcp"]).stdout.split("\n")[0].trim();
  const url = new URL(`postgres://${address}/postgres`);
  url.username = "postgres";
  url.password = password;
  return url.href;
}

const password = randomBytes(18).toString("hex");
process.env.POSTGRES_PASSWORD = password;

if (mode === "dev") {
  const env = existsSync(".env") ? readFileSync(".env", "utf8") : "";
  if (docker(["ps", "-aq", "-f", `name=^${name}$`]).stdout.trim()) {
    start(password);
    if (!/^DATABASE_URL=.+/m.test(env)) {
      throw new Error(`${name} exists but .env has no DATABASE_URL. Remove it with: docker rm -fv ${name}, then run again.`);
    }
    console.log("database already set up and running");
  } else {
    const url = start(password);
    const rest = env.split("\n").filter((l) => l && !/^(DATABASE_URL|APP_ORIGIN)=/.test(l));
    writeFileSync(".env", [...rest, `DATABASE_URL=${url}`, "APP_ORIGIN=http://localhost:8787", ""].join("\n"));
    console.log("database ready, DATABASE_URL written to .env");
  }
} else {
  const own = !process.env.DATABASE_URL;
  try {
    if (own) process.env.DATABASE_URL = start(password);
    execSync("npm -w @trailmate/api run test:api", { stdio: "inherit" });
  } catch (e) {
    process.exitCode = 1;
    if (!e.status) console.error(e.message);
  } finally {
    if (own) docker(["rm", "-fv", name]);
  }
}

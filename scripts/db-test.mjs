// Runs db/tests/*.sql against db/schema.sql in a throwaway Postgres container. Needs Docker.
// Local default: plain postgres with PostGIS column types swapped for text (no PostGIS image needed).
// CI: DB_IMAGE=postgis/postgis:17-3.5 STRIP_POSTGIS=0 runs the real schema.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";

const image = process.env.DB_IMAGE ?? "postgres:17-alpine";
const strip = process.env.STRIP_POSTGIS !== "0";
const name = `tm-dbtest-${process.pid}`;

const run = (args, input) => spawnSync("docker", args, { encoding: "utf8", input });
const psql = (db, sql) => run(["exec", "-i", name, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1"], sql);

let schema = ["db/schema.sql", ...readdirSync("db/migrations").sort().map((f) => `db/migrations/${f}`)]
  .map((f) => readFileSync(f, "utf8")).join("\n");
if (strip) {
  schema = schema
    .replace(/^CREATE EXTENSION IF NOT EXISTS postgis;\n/m, "")
    .replace(/geography\(Point,4326\)/g, "text")
    .replace(/geometry\(Polygon,4326\)/g, "text")
    .replace(/^CREATE INDEX places_geom_gix.*\n/m, "");
}

let failed = false;
try {
  const up = run(["run", "-d", "--name", name, "-e", "POSTGRES_PASSWORD=x", image]);
  if (up.status !== 0) throw new Error(`docker run failed: ${up.stderr}`);
  for (let i = 0; i < 30 && run(["exec", name, "pg_isready", "-h", "127.0.0.1", "-U", "postgres", "-q"]).status !== 0; i++) {
    spawnSync("node", ["-e", "setTimeout(()=>{},1000)"]);
  }
  for (const file of readdirSync("db/tests").filter((f) => f.endsWith(".sql")).sort()) {
    const db = file.replace(/\W/g, "_");
    run(["exec", name, "psql", "-U", "postgres", "-c", `create database ${db}`]);
    const load = psql(db, schema);
    const res = load.status === 0 ? psql(db, readFileSync(`db/tests/${file}`, "utf8")) : load;
    const out = `${res.stdout}${res.stderr}`;
    const bad = res.status !== 0 || /FAIL|ERROR/.test(out);
    failed ||= bad;
    console.log(`${bad ? "FAIL" : "ok  "} ${file}`);
    if (bad) console.log(out);
    else console.log(out.split("\n").filter((l) => /PASS/.test(l)).map((l) => `     ${l.replace(/^.*?(PASS)/, "$1")}`).join("\n"));
  }
} finally {
  run(["rm", "-fv", name]);
}
process.exit(failed ? 1 : 0);

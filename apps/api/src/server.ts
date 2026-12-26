import { serve } from "@hono/node-server";
import { app } from "./app";
import { purge } from "./retention";

// Listens on this machine only. `npm run dev:lan` opens it to the local network, to test on a phone:
// test data only, because everything except passwords and emails then crosses the Wi-Fi unencrypted.
const lan = process.argv.includes("--lan");
serve({ fetch: app.fetch, port: 8787, hostname: lan ? "0.0.0.0" : "127.0.0.1" }, (i) => console.log(`http://localhost:${i.port}${lan ? " (open to the local network)" : ""}`));

const clean = () => purge().catch((e: Error) => console.error(JSON.stringify({ error: `retention: ${e.message}` })));
void clean();
setInterval(clean, 24 * 60 * 60_000).unref();

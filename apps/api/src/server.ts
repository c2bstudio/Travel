import { serve } from "@hono/node-server";
import { app } from "./app";
import { purge } from "./retention";

// Local demo: listens on this machine only.
serve({ fetch: app.fetch, port: 8787, hostname: "127.0.0.1" }, (i) => console.log(`http://localhost:${i.port}`));

const clean = () => purge().catch((e: Error) => console.error(JSON.stringify({ error: `retention: ${e.message}` })));
void clean();
setInterval(clean, 24 * 60 * 60_000).unref();

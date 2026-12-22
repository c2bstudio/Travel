import { serve } from "@hono/node-server";
import { app } from "./app";

// Local demo: listens on this machine only.
serve({ fetch: app.fetch, port: 8787, hostname: "127.0.0.1" }, (i) => console.log(`http://localhost:${i.port}`));

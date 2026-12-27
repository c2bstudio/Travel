import { randomUUID } from "node:crypto";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { account } from "./account";
import { auth } from "./auth";
import { passkeyLogin, passkeys } from "./passkeys";
import { pool } from "./db";
import { discover } from "./discover";
import { envelope, sessionKey } from "./envelope";
import { googlePlaces } from "./google";
import { problem, Problem, type Env } from "./http";
import { photos } from "./photos";
import { me, places } from "./places";
import { search } from "./search";
import { trips } from "./trips";

const origin = process.env.APP_ORIGIN ?? "http://localhost:8787";

export const app = new Hono<Env>();

app.use(async (c, next) => {
  c.set("requestId", randomUUID());
  await next();
  c.header("x-request-id", c.get("requestId"));
  if (c.res.status >= 400) console.warn(JSON.stringify({ requestId: c.get("requestId"), status: c.res.status, method: c.req.method, path: c.req.path }));
});

app.use(
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
    },
    strictTransportSecurity: "max-age=31536000; includeSubDomains",
    referrerPolicy: "same-origin", // not "no-referrer": the reset page's POST would then carry no usable Origin
  }),
);

app.use("/v1/*", bodyLimit({ maxSize: 100 * 1024, onError: (c) => problem(c, 413, "Request too large") }));

// Cookie requests that change data must come from our own pages.
app.use("/v1/*", async (c, next) => {
  const from = c.req.header("origin");
  // No Origin and no cookie means a non-browser client (the mobile app): there is nothing a page could ride on.
  const nonBrowser = !from && !c.req.header("cookie");
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && from !== origin && !nonBrowser) throw new Problem(403, "Cross-site request blocked");
  await next();
});

app.use("/v1/*", envelope);

// for uptime checks: says only whether the app can reach its database
app.get("/healthz", async (c) => {
  try {
    await pool.query("SELECT 1");
    return c.json({ ok: true });
  } catch {
    return c.json({ ok: false }, 503);
  }
});

app.route("/v1", sessionKey);
app.route("/v1/auth", auth);
app.route("/v1/auth/passkey", passkeyLogin);
app.route("/v1/account/passkeys", passkeys);
app.route("/v1/account", account);
app.route("/v1", discover);
app.route("/v1", places);
app.route("/v1", photos);
app.route("/v1", googlePlaces);
app.route("/v1", search);
app.route("/v1/me", me);
app.route("/v1", trips);

// The pages a phone opens in a browser: the emailed reset link, and privacy and terms from sign-up.
// Without a cache rule browsers guess, and keep old scripts and styles after a release.
app.get("/*", serveStatic({
  root: "./public",
  rewriteRequestPath: (p) => (["/reset", "/privacy", "/terms"].includes(p) ? `${p}.html` : p),
  onFound: (_path, c) => c.header("cache-control", "no-cache"),
}));

app.notFound((c) => problem(c, 404, "Not found"));
app.onError((e, c) => {
  if (e instanceof Problem) {
    if (e.retryAfter) c.header("retry-after", String(e.retryAfter));
    return problem(c, e.status, e.message, e.type);
  }
  const code = (e as { code?: string }).code ?? "";
  if (code === "TM050") return problem(c, 409, "A trip can have at most 50 people");
  if (code === "23505") return problem(c, 409, "That already exists");
  if (code === "23503" || code === "23514" || code.startsWith("22")) return problem(c, 400, "Check the values sent");
  console.error(JSON.stringify({ requestId: c.get("requestId"), error: e.message, code }));
  return problem(c, 500, "Something went wrong");
});

import type { Context, MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import type { z } from "zod";

export type Env = { Variables: { requestId: string; userId: string; sealed?: { data: unknown } } };

export class Problem extends Error {
  constructor(readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 429, message: string, readonly retryAfter?: number, readonly type = "about:blank") {
    super(message);
  }
}

export const notFound = () => new Problem(404, "Not found");

/** RFC 7807 body. Only messages we wrote reach the client. */
export function problem(c: Context<Env>, status: number, title: string, type = "about:blank") {
  return c.body(JSON.stringify({ type, title, status, requestId: c.get("requestId") }), status as 400, {
    "content-type": "application/problem+json",
  });
}

export async function body<S extends z.ZodType>(c: Context<Env>, schema: S): Promise<z.infer<S>> {
  const sealed = c.get("sealed"); // already opened by the envelope middleware
  if (!sealed && !c.req.header("content-type")?.startsWith("application/json")) throw new Problem(400, "Send JSON");
  const parsed = schema.safeParse(sealed ? sealed.data : await c.req.json().catch(() => undefined));
  if (!parsed.success) throw new Problem(400, "Check the form values");
  return parsed.data;
}

export function clientIp(c: Context<Env>): string {
  // Behind our own proxy (deploy/Caddyfile) every connection comes from it, and all visitors would share one limit.
  // The proxy writes the visitor's address last. Without a proxy this header is whatever a visitor typed: ignored.
  // Set TRUST_PROXY only where the API has no published port of its own (client-ip.test.ts checks compose.yaml).
  const forwarded = process.env.TRUST_PROXY === "1" && c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (forwarded) return forwarded;
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "test"; // app.request() in tests has no socket
  }
}

// shortcut: counters live in this process. Move to Redis before running more than one instance.
const hits = new Map<string, { n: number; reset: number }>();

export const resetLimits = () => hits.clear(); // tests only

export function limit(key: string, max: number, windowMs = 60_000) {
  const now = Date.now();
  if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  let h = hits.get(key);
  if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
  if (++h.n > max) throw new Problem(429, "Too many requests, try again shortly", Math.ceil((h.reset - now) / 1000));
}

export const perIp = (name: string, max: number): MiddlewareHandler<Env> => async (c, next) => {
  limit(`${name}:${clientIp(c)}`, max);
  await next();
};

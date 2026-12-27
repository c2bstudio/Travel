import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { clientIp, type Env } from "../src/http";

const app = new Hono<Env>().get("/", (c) => c.text(clientIp(c)));
const seen = async (forwarded: string) => (await app.request("/", { headers: { "x-forwarded-for": forwarded } })).text();

afterEach(() => vi.unstubAllEnvs());

it("ignores a forwarded address when there is no proxy", async () => {
  vi.stubEnv("TRUST_PROXY", "");
  expect(await seen("203.0.113.9")).toBe("test");
});

it("counts by the address our proxy wrote, not one the visitor added", async () => {
  vi.stubEnv("TRUST_PROXY", "1");
  expect(await seen("198.51.100.1, 203.0.113.9")).toBe("203.0.113.9");
});

// TRUST_PROXY is safe only while visitors cannot reach the API except through the proxy.
it("publishes ports for the proxy alone", () => {
  const compose = readFileSync(new URL("../../../deploy/compose.yaml", import.meta.url), "utf8");
  const publishing = compose.split(/^ {2}(?=\w+:\r?$)/m).filter((s) => /^\s+(ports|network_mode):/m.test(s));
  expect(publishing.map((s) => s.split(":")[0])).toEqual(["caddy"]);
});

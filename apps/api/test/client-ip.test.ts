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
// each entry of a two-space-indented block that publishes a port or joins another network
const publishing = (compose: string) =>
  compose.replace(/#.*$/gm, "").split(/^ {2}(?=[^\s#])/m).filter((s) => /\b(ports|network_mode)\s*:/.test(s)).map((s) => s.split(":")[0]);

it("publishes ports for the proxy alone", () => {
  expect(publishing(readFileSync(new URL("../../../deploy/compose.yaml", import.meta.url), "utf8"))).toEqual(["caddy"]);
  // a second publisher is seen, whatever its name or style
  expect(publishing("  caddy:\n    ports: []\n  api:\n    # ports: none, ever\n  api-public:\n    ports: []\n  x.y: { network_mode: host }\n")).toEqual(["caddy", "api-public", "x.y"]);
});

// The client's rules on their own, with a stand-in cipher. The real one is run against the real
// server in apps/api/test/envelope.test.ts.
import { describe, expect, it } from "vitest";
import { fromB64u, sealedChannel, SealedError, toB64u, type Primitives, type Reply } from "./envelope";

const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
const read = (part: string) => JSON.parse(new TextDecoder().decode(fromB64u(part)));
const plain: Primitives = {
  random: (n) => new Uint8Array(n).map(() => Math.floor(Math.random() * 256)),
  seal: async (_key, _iv, data) => ({ ct: data, tag: new Uint8Array(16) }),
  open: async (_key, _iv, ct) => ct,
  wrap: (data) => data,
};

type Header = { jti: string; kid?: string; alg: string };
const jose = (header: object, value: unknown, status = 200): Reply =>
  ({ status, type: "application/jose", text: [toB64u(text(header)), "", "aXY", toB64u(text(value)), "dGFn"].join(".") });
const answer = (h: Header, value: unknown, status = 200) => jose({ alg: "dir", enc: "A256GCM", rsp: true, jti: h.jti }, value, status);
const json = (status: number, value: unknown): Reply => ({ status, type: "application/problem+json", text: typeof value === "string" ? value : JSON.stringify(value) });
const made = { id: "k1", expiresIn: 3600, now: 1000 };

/** A server that answers the key exchange properly and then whatever `then` says. */
function channel(then: (h: Header) => Reply, exchange: (h: Header) => Reply = (h) => answer(h, made), now?: () => number) {
  const paths: string[] = [];
  const request = sealedChannel(plain, async (path, _method, body) => {
    paths.push(path);
    const header = read(body.split(".")[0]!) as Header;
    return path === "/session-key" ? exchange(header) : then(header);
  }, now);
  return { paths, send: () => request("POST", "/auth/login", { a: 1 }) };
}

describe("sealed channel", () => {
  it("exchanges one key, reuses it and renews it when it is old", async () => {
    let clock = 0;
    const c = channel((h) => answer(h, { ok: h.kid }), undefined, () => clock);
    expect(await c.send()).toEqual({ status: 200, body: { ok: "k1" }, sealed: true });
    await c.send();
    clock = 3_600_000;
    await c.send();
    expect(c.paths.filter((p) => p === "/session-key")).toHaveLength(2);
  });

  it("does not send anything when there is no session", async () => {
    for (const reply of [json(400, {}), json(429, {}), json(200, made)]) {
      const c = channel(() => reply, () => reply);
      await expect(c.send()).rejects.toThrow(SealedError);
      expect(c.paths).toEqual(["/session-key"]);
    }
  });

  it("refuses answers that are not the answer to this request", async () => {
    const wrong: ((h: Header) => Reply)[] = [
      (h) => answer({ ...h, jti: "another" }, {}),
      (h) => jose({ alg: "dir", enc: "A256GCM", jti: h.jti }, {}), // a request played back as an answer
      () => json(200, { token: "x" }), // not encrypted
      () => ({ status: 200, type: "application/jose", text: "nonsense" }),
      () => ({ status: 200, type: "application/jose", text: "!!.a.b.c.d" }),
    ];
    for (const reply of wrong) await expect(channel(reply).send()).rejects.toThrow(SealedError);
  });

  it("passes on empty answers and refusals sent in the clear, and retries an expired key once", async () => {
    expect(await channel(() => json(204, "")).send()).toEqual({ status: 204, body: null });
    expect(await channel(() => json(413, { title: "Request too large" })).send()).toEqual({ status: 413, body: { title: "Request too large" } });
    expect(await channel(() => json(500, "<html>")).send()).toEqual({ status: 500, body: null });
    const c = channel(() => json(409, { type: "urn:trailmate:key-expired" }));
    expect((await c.send()).status).toBe(409);
    expect(c.paths).toEqual(["/session-key", "/auth/login", "/session-key", "/auth/login"]);
  });

  it("hands the caller's context to every attempt, so a retry can be refused for another account", async () => {
    const seen: [string, unknown][] = [];
    const request = sealedChannel(plain, async (path, _method, body, context) => {
      seen.push([path, context]);
      return path === "/session-key" ? answer(read(body.split(".")[0]!) as Header, made) : json(409, { type: "urn:trailmate:key-expired" });
    });
    expect(await request("POST", "/auth/login", {}, 7)).not.toHaveProperty("sealed"); // in the clear: the route decided nothing
    expect(seen).toEqual([["/session-key", undefined], ["/auth/login", 7], ["/session-key", undefined], ["/auth/login", 7]]);
  });
});

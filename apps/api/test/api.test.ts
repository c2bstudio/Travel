import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { mail } from "../src/mail";
import { resetLimits } from "../src/http";

const ORIGIN = "http://localhost:8787";

async function call(path: string, cookie = "", method = "GET", data?: unknown, origin = ORIGIN) {
  const res = await app.request(`/v1${path}`, {
    method,
    headers: { cookie, origin, ...(data ? { "content-type": "application/json" } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  const json = (await res.json().catch(() => null)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return { status: res.status, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", json, headers: res.headers };
}

const PASSWORD = "correct horse battery";
let link = "";
vi.spyOn(mail, "sendVerification").mockImplementation(async (_to, url) => void (link = url));
const tokenOf = (url: string) => new URL(url).searchParams.get("verify")!;

async function user(name: string) {
  const email = `${randomUUID()}@example.com`;
  expect((await call("/auth/signup", "", "POST", { email, password: PASSWORD, name })).status).toBe(202);
  const res = await call("/auth/verify", "", "POST", { token: tokenOf(link), password: PASSWORD });
  expect(res.status).toBe(200);
  return { cookie: res.cookie, email, headers: res.headers };
}

afterAll(() => pool.end());
beforeEach(() => resetLimits());

describe("api", () => {
  let a = "", b = "", outsider = "", trip = "", members: { id: string; name: string }[] = [];

  it("sets a hardened session cookie and security headers", async () => {
    const res = await user("A");
    a = res.cookie;
    const raw = res.headers.get("set-cookie")!;
    expect(raw).toContain("__Host-sid=");
    for (const part of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(raw).toContain(part);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    b = (await user("B")).cookie;
    outsider = (await user("C")).cookie;
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const one = await call("/auth/login", "", "POST", { email: "nobody@example.com", password: "wrong password" });
    expect([one.status, one.json.title]).toEqual([401, "Wrong email or password"]);
  });

  it("does not reveal or take over registered accounts", async () => {
    const taken = await user("D");
    link = "";
    const again = await call("/auth/signup", "", "POST", { email: taken.email, password: "another password", name: "E" });
    expect([again.status, link]).toEqual([202, ""]);
    expect((await call("/auth/login", "", "POST", { email: taken.email, password: "another password" })).status).toBe(401);

    const email = `${randomUUID()}@example.com`;
    await call("/auth/signup", "", "POST", { email, password: PASSWORD, name: "F" });
    expect((await call("/auth/login", "", "POST", { email, password: PASSWORD })).status).toBe(401);
    expect((await call("/auth/verify", "", "POST", { token: tokenOf(link), password: "not the password" })).status).toBe(401);
  });

  it("blocks cross-site writes and unknown fields", async () => {
    expect((await call("/trips", a, "POST", { name: "x", displayName: "A" }, "https://evil.example")).status).toBe(403);
    expect((await call("/trips", a, "POST", { name: "x", displayName: "A", role: "admin" })).status).toBe(400);
    expect((await call("/trips")).status).toBe(401);
  });

  it("lets a friend join once with an invite code", async () => {
    trip = (await call("/trips", a, "POST", { name: "Goa", displayName: "A" })).json.id;
    const { token } = (await call(`/trips/${trip}/invite`, a, "POST", {})).json;
    expect((await call("/join", b, "POST", { token, displayName: "B" })).status).toBe(200);
    expect((await call("/join", outsider, "POST", { token, displayName: "C" })).status).toBe(404);
    members = (await call(`/trips/${trip}`, a)).json.members;
    expect(members.map((m) => m.name)).toEqual(["A", "B"]);
  });

  it("says a trip is full instead of calling the invite expired", async () => {
    const full = (await call("/trips", a, "POST", { name: "Big", displayName: "A" })).json.id;
    await pool.query("INSERT INTO trip_members (trip_id, display_name, role) SELECT $1, 'g' || n, 'guest' FROM generate_series(1, 49) n", [full]);
    const { token } = (await call(`/trips/${full}/invite`, a, "POST", {})).json;
    const res = await call("/join", b, "POST", { token, displayName: "B" });
    expect([res.status, res.json.title]).toEqual([409, "A trip can have at most 50 people"]);
  });

  it("returns 404 to outsiders on every trip route", async () => {
    const m = members[0]!.id;
    const routes: [string, string, unknown?][] = [
      [`/trips/${trip}`, "GET"],
      [`/trips/${trip}/invite`, "POST", {}],
      [`/trips/${trip}/guests`, "POST", { displayName: "x" }],
      [`/trips/${trip}/upi`, "PUT", { upi: "x1@bank" }],
      [`/trips/${trip}/items`, "POST", { placeId: randomUUID(), day: 0 }],
      [`/trips/${trip}/expenses`, "POST", { id: randomUUID(), title: "x", amount: 100, paidBy: m, split: { mode: "equal", members: [m] } }],
      [`/trips/${trip}/expenses/${randomUUID()}/void`, "POST", {}],
      [`/trips/${trip}/settlements`, "POST", { id: randomUUID(), from: m, to: members[1]!.id, amount: 1 }],
    ];
    for (const [path, method, data] of routes) expect([path, (await call(path, outsider, method, data)).status]).toEqual([path, 404]);
    expect((await call("/trips", outsider)).json.trips).toEqual([]);
  });

  it("splits, records once on retry, voids and settles", async () => {
    const [m1, m2] = members.map((m) => m.id) as [string, string];
    const bill = { id: randomUUID(), title: "Dinner", amount: 10001, paidBy: m1, split: { mode: "equal", members: [m1, m2] } };
    expect((await call(`/trips/${trip}/expenses`, b, "POST", bill)).status).toBe(201);
    expect((await call(`/trips/${trip}/expenses`, b, "POST", bill)).status).toBe(200);
    let view = (await call(`/trips/${trip}`, a)).json;
    expect(view.balances).toEqual({ [m1]: 5000, [m2]: -5000 });
    expect(view.transfers).toEqual([{ from: m2, to: m1, amount: 5000 }]);

    await call(`/trips/${trip}/settlements`, b, "POST", { id: randomUUID(), from: m2, to: m1, amount: 5000 });
    view = (await call(`/trips/${trip}`, a)).json;
    expect(view.transfers).toEqual([]);

    expect((await call(`/trips/${trip}/expenses/${bill.id}/void`, a, "POST", {})).status).toBe(204);
    expect((await call(`/trips/${trip}/expenses/${bill.id}/void`, a, "POST", {})).status).toBe(404);
  });

  it("rejects a payer from another trip and splits that do not add up", async () => {
    const other = (await call("/trips", outsider, "POST", { name: "Other", displayName: "C" })).json.id;
    const stranger = (await call(`/trips/${other}`, outsider)).json.me;
    const m = members[0]!.id;
    const wrongPayer = { id: randomUUID(), title: "x", amount: 100, paidBy: stranger, split: { mode: "equal", members: [m] } };
    expect((await call(`/trips/${trip}/expenses`, a, "POST", wrongPayer)).status).toBe(400);
    const short = { id: randomUUID(), title: "x", amount: 100, paidBy: m, split: { mode: "exact", amounts: { [m]: 40 } } };
    expect((await call(`/trips/${trip}/expenses`, a, "POST", short)).status).toBe(400);
  });

  it("searches places by distance", async () => {
    await pool.query("INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (1, 'n', 'hospital', 'Test Hospital', ST_SetSRID(ST_MakePoint(73.83, 15.49), 4326)::geography) ON CONFLICT DO NOTHING");
    const res = await call("/discover?lat=15.49&lng=73.82&category=hospital");
    expect(res.status).toBe(200);
    expect(res.json.places[0]).toMatchObject({ name: "Test Hospital", openNow: null });
    expect(res.json.places[0].why).toContain("km away");
    expect((await call("/discover?lat=999&lng=0&category=hospital")).status).toBe(400);
  });
});

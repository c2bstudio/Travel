import { passwordProblem, passwordStrength } from "../public/password.js";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { mail } from "../src/mail";
import { DAILY_CALLS } from "../src/google";
import { resetLimits } from "../src/http";
import { purge } from "../src/retention";
import { afterRestore, handovers, readLive } from "../src/after-restore";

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
let code = "";
const verification = vi.spyOn(mail, "sendVerification").mockImplementation(async (_to, sent) => void (code = sent));

async function user(name: string) {
  const email = `${randomUUID()}@example.com`;
  expect((await call("/auth/signup", "", "POST", { email, password: PASSWORD, name, accept: true })).status).toBe(202);
  const res = await call("/auth/verify", "", "POST", { token: code, password: PASSWORD });
  expect(res.status).toBe(200);
  return { cookie: res.cookie, email, headers: res.headers };
}

/** Stands in for a phone's fingerprint reader: the same bytes a real one sends, signed with a real key. */
function fakeDevice() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = randomBytes(32);
  const hash = (data: Buffer | string) => createHash("sha256").update(data).digest();
  const url = (data: Buffer) => data.toString("base64url");
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN }));
  const head = (flags: number, count: number) => Buffer.concat([hash("localhost"), Buffer.from([flags, 0, 0, 0, count])]);
  const base = { id: url(id), rawId: url(id), type: "public-key", clientExtensionResults: {} };
  return {
    id: url(id),
    create(challenge: string) {
      const jwk = publicKey.export({ format: "jwk" });
      const x = Buffer.from(jwk.x!, "base64url");
      const y = Buffer.from(jwk.y!, "base64url");
      const key = Buffer.concat([Buffer.from("a5010203262001215820", "hex"), x, Buffer.from("225820", "hex"), y]);
      const data = Buffer.concat([head(0x45, 0), Buffer.alloc(16), Buffer.from([0, id.length]), id, key]);
      const attestation = Buffer.concat([Buffer.from("a363666d74646e6f6e656761747453746d74a068617574684461746158", "hex"), Buffer.from([data.length]), data]);
      return { ...base, response: { clientDataJSON: url(client("webauthn.create", challenge)), attestationObject: url(attestation) } };
    },
    get(challenge: string, count = 1) {
      const clientData = client("webauthn.get", challenge);
      const data = head(0x05, count);
      const signature = sign("sha256", Buffer.concat([data, hash(clientData)]), privateKey);
      return { ...base, response: { clientDataJSON: url(clientData), authenticatorData: url(data), signature: url(signature) } };
    },
  };
}

const cookies = (res: { headers: Headers }, name: string) => res.headers.getSetCookie().map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`) && !c.endsWith("="));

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

  it("serves the pages a phone opens in a browser, and nothing of the old web app", async () => {
    for (const [path, type] of [["/reset", "text/html"], ["/privacy", "text/html"], ["/terms", "text/html"], ["/reset.js", "javascript"], ["/password.js", "javascript"], ["/page.css", "text/css"]] as const) {
      const res = await app.request(path);
      expect([res.status, res.headers.get("content-type")], path).toEqual([200, expect.stringContaining(type)]);
      expect(res.headers.get("cache-control"), path).toBe("no-cache");
      expect(res.headers.get("content-security-policy"), path).toContain("default-src 'self'");
    }
    for (const path of ["/", "/index.html", "/js/main.js", "/app.css", "/icons.svg", "/vendor/maplibre-gl.css"]) expect((await app.request(path)).status, path).toBe(404);
  });

  it("prints no sign-up code or reset link for a real site", async () => {
    verification.mockRestore();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      vi.stubEnv("APP_ORIGIN", "https://trailmate.example");
      await expect(mail.sendVerification("a@example.com", "secret-code")).rejects.toThrow("no mail service");
      expect(log).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
      vi.spyOn(mail, "sendVerification").mockImplementation(async (_to, sent) => void (code = sent));
    }
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const one = await call("/auth/login", "", "POST", { email: "nobody@example.com", password: "wrong password" });
    expect([one.status, one.json.title]).toEqual([401, "Email or password is incorrect"]);
  });

  it("does not reveal or take over registered accounts", async () => {
    const taken = await user("D");
    code = "";
    const again = await call("/auth/signup", "", "POST", { email: taken.email, password: "another password", name: "E", accept: true });
    expect([again.status, code]).toEqual([202, ""]);
    expect((await call("/auth/login", "", "POST", { email: taken.email, password: "another password" })).status).toBe(401);

    const email = `${randomUUID()}@example.com`;
    await call("/auth/signup", "", "POST", { email, password: PASSWORD, name: "F", accept: true });
    expect((await call("/auth/login", "", "POST", { email, password: PASSWORD })).status).toBe(401);
    expect((await call("/auth/verify", "", "POST", { token: code, password: "not the password" })).status).toBe(401);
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

  it("gives the mobile app a bearer token, and browsers never", async () => {
    const { email } = await user("M");
    const send = (path: string, headers: Record<string, string>, data?: unknown) =>
      app.request(`/v1${path}`, { method: data ? "POST" : "GET", headers: { "content-type": "application/json", ...headers }, body: data ? JSON.stringify(data) : undefined });

    const fromPage = await send("/auth/login", { origin: ORIGIN, "x-client": "mobile" }, { email, password: PASSWORD });
    expect(await fromPage.json()).not.toHaveProperty("token");

    const fromApp = await send("/auth/login", { "x-client": "mobile" }, { email, password: PASSWORD });
    expect(fromApp.headers.get("set-cookie")).toBeNull();
    const { token } = (await fromApp.json()) as { token: string };
    const authorization = `Bearer ${token}`;
    expect((await send("/trips", { authorization })).status).toBe(200);
    expect((await send("/trips", { authorization }, { name: "App trip", displayName: "M" })).status).toBe(201);
    expect((await send("/trips", { authorization: "Bearer not-a-real-token-000000" })).status).toBe(401);
    expect((await send("/trips", { cookie: a }, { name: "x", displayName: "x" })).status).toBe(403);
    await send("/auth/logout", { authorization }, {});
    expect((await send("/trips", { authorization })).status).toBe(401);
  });

  it("answers every bad sign-in with the same message", async () => {
    const { email } = await user("S");
    const attempts = [
      { email, password: `${PASSWORD}-wrong` },
      { email, password: "short" },
      { email: "not-an-email", password: PASSWORD },
      { email: "nobody@example.test", password: PASSWORD },
    ];
    for (const data of attempts) {
      const res = await app.request("/v1/auth/login", { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(data) });
      expect([res.status, ((await res.json()) as { title: string }).title]).toEqual([401, "Email or password is incorrect"]);
    }
  });

  it("refuses weak new passwords and grades the rest", () => {
    for (const bad of ["short", "password123", "Qwerty@123", "aaaaaaaaaa", "12345678", "asha.rao-2026"]) {
      expect(passwordProblem(bad, "asha.rao@example.test", "Asha"), bad).not.toBe("");
    }
    expect(passwordStrength("mango-bus-7")).toBe("Good");
    expect(passwordStrength("mango bus lantern river")).toBe("Strong");
  });

  it("resets a password once, ends other sessions and never says if an email exists", async () => {
    const { email, cookie } = await user("R");
    const post = (path: string, data: unknown) =>
      app.request(`/v1/auth${path}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(data) });
    const sent = vi.spyOn(mail, "sendReset").mockResolvedValue();

    const unknown = await post("/forgot", { email: "nobody@example.test" });
    const known = await post("/forgot", { email });
    expect([unknown.status, await unknown.json()]).toEqual([known.status, await known.json()]);
    expect(sent).toHaveBeenCalledTimes(1);
    const link = new URL(sent.mock.calls[0]![1]);
    expect([link.origin, link.pathname, link.search]).toEqual([ORIGIN, "/reset", ""]); // the token stays out of server logs
    const token = link.hash.slice(1);
    const next = "a brand new long passphrase";

    expect((await post("/verify", { token, password: PASSWORD })).status).toBe(401); // a reset link cannot sign in
    expect((await post("/reset", { token, password: "password123" })).status).toBe(400); // and survives a weak try
    expect((await post("/reset", { token, password: next })).status).toBe(200);
    expect((await post("/reset", { token, password: next })).status).toBe(401);
    expect((await app.request("/v1/trips", { headers: { cookie } })).status).toBe(401);
    expect((await post("/login", { email, password: PASSWORD })).status).toBe(401);
    expect((await post("/login", { email, password: next })).status).toBe(200);
    sent.mockRestore();
  });

  it("gives no session to a sign-in that overlaps a password reset", async () => {
    const { email } = await user("Q");
    const id = (await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email])).rows[0]!.id;
    const reset = await pool.connect();
    try {
      await reset.query("BEGIN");
      await reset.query("UPDATE user_credentials SET password_hash = 'changed.changed' WHERE user_id = $1", [id]);
      const login = call("/auth/login", "", "POST", { email, password: PASSWORD }); // still reads the old hash
      await new Promise((done) => setTimeout(done, 1000));
      await reset.query("DELETE FROM sessions WHERE user_id = $1", [id]);
      await reset.query("COMMIT");
      expect((await login).status).toBe(401);
    } finally {
      reset.release();
    }
    expect((await pool.query("SELECT 1 FROM sessions WHERE user_id = $1", [id])).rowCount).toBe(0);
  });

  it("filters and pages places", async () => {
    const add = (osm: number, name: string, tags: object) =>
      pool.query(
        `INSERT INTO places (osm_id, osm_type, category, name, geom, tags)
         VALUES ($1, 'n', 'restaurant', $2, ST_SetSRID(ST_MakePoint(80.0, 13.0), 4326)::geography, $3) ON CONFLICT DO NOTHING`,
        [osm, name, JSON.stringify(tags)],
      );
    await add(901, "Always Veg", { opening_hours: "24/7", "diet:vegetarian": "only", phone: "+91 832 222 1111" });
    await add(902, "Never Open", { opening_hours: "off", phone: "<script>alert(1)</script>" });
    await add(903, "No Details", { cuisine: "non-vegetarian", phone: "------" });
    const get = async (extra: string) => (await call(`/discover?lat=13&lng=80&radius=1000&category=restaurant${extra}`)).json;
    const names = (r: Awaited<ReturnType<typeof get>>) => (r.places as { name: string }[]).map((p) => p.name).sort();

    expect(names(await get(""))).toEqual(["Always Veg", "Never Open", "No Details"]);
    expect(names(await get("&open_now=1"))).toEqual(["Always Veg"]);
    expect(names(await get("&open_24h=1"))).toEqual(["Always Veg"]);
    expect(names(await get("&veg=1"))).toEqual(["Always Veg"]);
    const all = await get("");
    expect(all.places.find((p: { name: string }) => p.name === "Never Open").phone).toBeNull();

    expect(all.places.find((p: { name: string }) => p.name === "No Details")).toMatchObject({ vegetarian: false, phone: null });

    // an open place farther away than 500 closed ones must still be found
    await pool.query(
      `INSERT INTO places (osm_id, osm_type, category, name, geom, tags)
       SELECT 10000 + g, 'n', 'atm', 'Shut ' || g, ST_SetSRID(ST_MakePoint(81.0, 13.0), 4326)::geography, '{"opening_hours":"off"}' FROM generate_series(1, 501) g
       ON CONFLICT DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO places (osm_id, osm_type, category, name, geom, tags)
       VALUES (20000, 'n', 'atm', 'Far But Open', ST_SetSRID(ST_MakePoint(81.01, 13.0), 4326)::geography, '{"opening_hours":"24/7"}') ON CONFLICT DO NOTHING`,
    );
    const open = (await call("/discover?lat=13&lng=81&radius=5000&category=atm&open_now=1")).json;
    expect([open.total, open.places[0]?.name]).toEqual([1, "Far But Open"]);

    const first = await get("&limit=2");
    const rest = await get(`&limit=2&offset=${first.nextOffset}`);
    expect([first.total, first.nextOffset, rest.nextOffset]).toEqual([3, 2, null]);
    expect([...names(first), ...names(rest)].sort()).toEqual(names(all));
    expect((await call("/discover?lat=13&lng=80&category=restaurant&veg=yes")).status).toBe(400);
  });

  /** A signed-in request with any method, for the routes `call` cannot express. */
  const send = (cookie: string, method: string, path: string, data?: unknown) =>
    app.request(`/v1${path}`, { method, headers: { cookie, origin: ORIGIN, ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });

  it("changes a password, signs out other devices and signs out everywhere", async () => {
    const me = await user("P");
    const login = async (password: string) => call("/auth/login", "", "POST", { email: me.email, password });
    const other = (await login(PASSWORD)).cookie;
    const next = "another long passphrase";

    expect((await send(me.cookie, "POST", "/account/password", { current: "not it at all", password: next })).status).toBe(403);
    const weak = await send(me.cookie, "POST", "/account/password", { current: PASSWORD, password: "password123" });
    expect([weak.status, ((await weak.json()) as { title: string }).title]).toEqual([400, "That password is too easy to guess"]);
    const sent = vi.spyOn(mail, "sendReset").mockResolvedValue();
    await call("/auth/forgot", "", "POST", { email: me.email });
    const resetToken = new URL(sent.mock.calls[0]![1]).hash.slice(1);
    sent.mockRestore();
    expect((await send(me.cookie, "POST", "/account/password", { current: PASSWORD, password: next })).status).toBe(204);
    expect([(await send(me.cookie, "GET", "/trips")).status, (await send(other, "GET", "/trips")).status]).toEqual([200, 401]);
    expect((await login(PASSWORD)).status).toBe(401);
    expect((await call("/auth/reset", "", "POST", { token: resetToken, password: "yet another long phrase" })).status).toBe(401);

    const second = (await login(next)).cookie;
    expect((await send(me.cookie, "POST", "/account/sign-out-others", {})).status).toBe(204);
    expect([(await send(me.cookie, "GET", "/trips")).status, (await send(second, "GET", "/trips")).status]).toEqual([200, 401]);
    const third = (await login(next)).cookie;
    expect((await send(me.cookie, "POST", "/account/sign-out-everywhere", {})).status).toBe(204);
    expect([(await send(me.cookie, "GET", "/trips")).status, (await send(third, "GET", "/trips")).status]).toEqual([401, 401]);
  });

  it("logs account actions once, without values, and keeps the log after the account is gone", async () => {
    const me = await user("Log");
    const id = (await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [me.email])).rows[0]!.id;
    const logged = async () => (await pool.query<{ action: string; target: string | null; request_id: string }>("SELECT action, target, request_id FROM audit_log WHERE user_id = $1 ORDER BY id", [id])).rows;
    const next = "seven quiet herons";

    expect((await call("/account/password", me.cookie, "POST", { current: "not it at all", password: next })).status).toBe(403);
    expect((await call("/account/password", me.cookie, "POST", { current: PASSWORD, password: next })).status).toBe(204);
    // nothing to end, so nothing to log
    expect((await call("/account/sign-out-others", me.cookie, "POST", {})).status).toBe(204);
    expect((await call("/account/delete", me.cookie, "POST", { password: next })).status).toBe(204);

    const rows = await logged();
    expect(rows.map((r) => r.action)).toEqual(["account.signup", "account.verify", "session.start", "password.change", "account.delete"]);
    expect(rows.every((r) => r.request_id)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(me.email);
    expect(JSON.stringify(rows)).not.toContain(next);

    await pool.query("UPDATE audit_log SET at = now() - interval '13 months' WHERE user_id = $1", [id]);
    await purge();
    expect(await logged()).toEqual([]);
  });

  it("stamps a changed row", async () => {
    const me = await user("Stamp");
    const stamp = async () => (await pool.query<{ at: string }>("SELECT updated_at::text AS at FROM users WHERE email = $1", [me.email])).rows[0]!.at;
    const before = await stamp();
    await pool.query("UPDATE users SET name = 'Stamped' WHERE email = $1", [me.email]);
    expect(await stamp() > before).toBe(true);
  });

  it("hides what was deleted everywhere, keeps it 30 days, then removes it", async () => {
    const me = await user("Gone");
    const as = (path: string, method = "GET", data?: unknown) => call(path, me.cookie, method, data);
    const userId = (await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [me.email])).rows[0]!.id;
    const place = (await pool.query<{ id: string }>(
      "INSERT INTO places (osm_type, osm_id, name, category, geom) VALUES ('n', $1, 'Soft delete cafe', 'restaurant', ST_MakePoint(73.8, 15.5)) RETURNING id", [Date.now()])).rows[0]!.id;
    const count = async (sql: string) => Number((await pool.query<{ n: string }>(sql, [userId])).rows[0]!.n);

    // saved place
    await as(`/me/saved/${place}`, "PUT", {});
    expect((await as(`/me/saved/${place}`, "DELETE")).status).toBe(204);
    expect((await as("/me/saved")).json.places).toEqual([]);
    expect((await as(`/me/places/${place}`)).json.saved).toBe(false);
    expect((await as("/me/summary")).json.saved).toBe(0);
    expect(await count("SELECT count(*) AS n FROM saved_places WHERE user_id = $1 AND deleted_at IS NOT NULL")).toBe(1);
    await as(`/me/saved/${place}`, "PUT", {});
    expect((await as("/me/saved")).json.places).toHaveLength(1);
    await as(`/me/saved/${place}`, "DELETE");

    // review
    await as(`/me/places/${place}/review`, "PUT", { rating: 2, body: "Gone soon" });
    expect((await as(`/me/places/${place}/review`, "DELETE")).status).toBe(204);
    const page = (await as(`/places/${place}`)).json;
    expect([page.reviewCount, page.reviews]).toEqual([0, []]);
    expect((await as(`/me/places/${place}`)).json.review).toBeNull();
    await as(`/me/places/${place}/review`, "PUT", { rating: 5 });
    expect((await as(`/places/${place}`)).json.reviewCount).toBe(1);
    await as(`/me/places/${place}/review`, "DELETE");

    // a stop, then the whole trip
    const id = (await as("/trips", "POST", { name: "Soon gone", displayName: "Gone" })).json.id as string;
    await as(`/trips/${id}/items`, "POST", { placeId: place, day: 0 });
    const item = (await as(`/trips/${id}`)).json.items[0].id as string;
    expect((await as(`/me/places/${place}`)).json.trips).toEqual([{ id, name: "Soon gone", items: [item], days: [0] }]);
    expect((await as(`/trips/${id}/items/${item}`, "DELETE")).status).toBe(204);
    expect((await as(`/trips/${id}/items/${item}`, "DELETE")).status).toBe(404);
    expect((await as(`/trips/${id}`)).json.items).toEqual([]);
    expect((await as(`/me/places/${place}`)).json.trips).toEqual([]);
    const invite = (await as(`/trips/${id}/invite`, "POST", {})).json.token as string;
    expect((await as(`/trips/${id}`, "DELETE")).status).toBe(204);
    expect((await as(`/trips/${id}`)).status).toBe(404);
    expect((await as(`/trips/${id}`, "PATCH", { name: "Back" })).status).toBe(404);
    expect((await as(`/trips/${id}/guests`, "POST", { displayName: "X" })).status).toBe(404);
    expect((await as("/trips")).json.trips).toEqual([]);
    expect((await as("/me/summary")).json.trips).toEqual([]);
    const friend = await user("Late");
    expect((await call("/join", friend.cookie, "POST", { token: invite, displayName: "Late" })).status).toBe(404);

    const exported = (await as("/account/export")).json;
    expect(exported.trips[0].deleted_at).toBeTruthy();

    await purge(); // too soon
    expect(await count("SELECT count(*) AS n FROM trips WHERE owner_id = $1")).toBe(1);
    await pool.query("UPDATE trips SET deleted_at = now() - interval '31 days' WHERE owner_id = $1", [userId]);
    await pool.query("UPDATE reviews SET deleted_at = now() - interval '31 days' WHERE user_id = $1", [userId]);
    await pool.query("UPDATE saved_places SET deleted_at = now() - interval '31 days' WHERE user_id = $1", [userId]);
    await purge();
    for (const table of ["SELECT count(*) AS n FROM trips WHERE owner_id = $1", "SELECT count(*) AS n FROM reviews WHERE user_id = $1", "SELECT count(*) AS n FROM saved_places WHERE user_id = $1"]) {
      expect(await count(table)).toBe(0);
    }
  });

  it("lets owners edit trips and members leave, but never drops someone who is in a bill", async () => {
    const own = await user("O"), friend = await user("F"), outsider = await user("X");
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Old name", displayName: "Own" })).json.id;
    const invite = (await (await send(own.cookie, "POST", `/trips/${tripId}/invite`, { minutes: 30 })).json()) as { token: string };
    expect((await send(own.cookie, "POST", `/trips/${tripId}/invite`, { minutes: 999999 })).status).toBe(400);
    await call("/join", friend.cookie, "POST", { token: invite.token, displayName: "Fr" });
    const view = async () => (await call(`/trips/${tripId}`, own.cookie)).json;
    const members = (await view()).members as { id: string; role: string }[];
    const ownerId = members.find((m) => m.role === "owner")!.id, friendId = members.find((m) => m.role === "member")!.id;

    await pool.query("INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (30001, 'n', 'attraction', 'Stop', ST_SetSRID(ST_MakePoint(70, 10), 4326)::geography) ON CONFLICT DO NOTHING");
    const placeId = (await pool.query<{ id: string }>("SELECT id FROM places WHERE osm_id = 30001")).rows[0]!.id;
    for (let i = 0; i < 2; i++) expect((await send(friend.cookie, "POST", `/trips/${tripId}/items`, { placeId, day: 0 })).status).toBe(201);
    const items = async () => (await view()).items as { id: string; day: number }[];
    const inTrips = async (cookie: string) => ((await (await send(cookie, "GET", `/me/places/${placeId}`)).json()) as { trips: { id: string; items: string[] }[] }).trips;
    expect((await inTrips(friend.cookie)).map((t) => [t.id, t.items.length])).toEqual([[tripId, 2]]);
    expect(await inTrips(outsider.cookie)).toEqual([]);
    expect((await send(friend.cookie, "PATCH", `/trips/${tripId}`, { startsOn: "2027-01-02", endsOn: "2027-01-04" })).status).toBe(403);
    expect((await send(own.cookie, "PATCH", `/trips/${tripId}`, { startsOn: "2027-01-02" })).status).toBe(400);
    expect((await send(own.cookie, "PATCH", `/trips/${tripId}`, { startsOn: "2027-01-02", endsOn: "2027-01-04" })).status).toBe(204);
    expect((await view()).trip).toMatchObject({ name: "Old name", startsOn: "2027-01-02", endsOn: "2027-01-04" });
    const [first, second] = await items();
    await send(friend.cookie, "PATCH", `/trips/${tripId}/items/${second!.id}`, { move: "up" });
    expect((await items()).map((i) => i.id)).toEqual([second!.id, first!.id]);
    await send(friend.cookie, "PATCH", `/trips/${tripId}/items/${second!.id}`, { day: 2 });
    expect((await items()).map((i) => i.day)).toEqual([0, 2]);
    expect((await send(friend.cookie, "DELETE", `/trips/${tripId}/items/${first!.id}`)).status).toBe(204);

    const forbidden = [
      await send(friend.cookie, "PATCH", `/trips/${tripId}`, { name: "Mine" }),
      await send(friend.cookie, "DELETE", `/trips/${tripId}`),
      await send(friend.cookie, "DELETE", `/trips/${tripId}/members/${ownerId}`),
    ];
    expect(forbidden.map((r) => r.status)).toEqual([403, 403, 403]);
    expect((await send(own.cookie, "DELETE", `/trips/${tripId}/members/${ownerId}`)).status).toBe(409);

    // every trip route hides the trip from a stranger, and needs a session at all
    const routes: [string, string, unknown?][] = [
      ["GET", ""], ["PATCH", "", { name: "x" }], ["DELETE", ""], ["POST", "/invite", {}], ["POST", "/guests", { displayName: "x" }],
      ["PUT", "/upi", { upi: "ab@cd" }], ["POST", "/items", { placeId, day: 0 }], ["PATCH", `/items/${second!.id}`, { day: 1 }],
      ["DELETE", `/items/${second!.id}`], ["DELETE", `/members/${friendId}`], ["POST", `/expenses/${randomUUID()}/void`, {}],
      ["POST", "/settlements", { id: randomUUID(), from: friendId, to: ownerId, amount: 1 }],
      ["POST", "/expenses", { id: randomUUID(), title: "x", amount: 1, paidBy: ownerId, split: { mode: "equal", members: [ownerId] } }],
    ];
    for (const [method, path, data] of routes) {
      expect((await send(outsider.cookie, method, `/trips/${tripId}${path}`, data)).status, `${method} ${path}`).toBe(404);
      expect((await send("", method, `/trips/${tripId}${path}`, data)).status, `signed out ${method} ${path}`).toBe(401);
    }

    expect((await send(own.cookie, "PATCH", `/trips/${tripId}`, { name: "New name" })).status).toBe(204);
    expect((await view()).trip.name).toBe("New name");
    await send(own.cookie, "POST", `/trips/${tripId}/expenses`, { id: randomUUID(), title: "Cab", amount: 100, paidBy: ownerId, split: { mode: "equal", members: [ownerId, friendId] } });
    expect((await send(friend.cookie, "DELETE", `/trips/${tripId}/members/${friendId}`)).status).toBe(409);

    // deleting the owner's account hands the trip to the friend and keeps the bill
    expect((await send(own.cookie, "POST", "/account/delete", { password: "wrong password here" })).status).toBe(403);
    expect((await send(own.cookie, "POST", "/account/delete", { password: PASSWORD })).status).toBe(204);
    expect((await send(own.cookie, "GET", "/trips")).status).toBe(401);
    const after = (await call(`/trips/${tripId}`, friend.cookie)).json;
    expect(after.members.map((m: { name: string; role: string }) => [m.name, m.role]).sort()).toEqual([["Former member", "member"], ["Fr", "owner"]]);
    expect(after.expenses).toHaveLength(1);

    expect((await send(friend.cookie, "DELETE", `/trips/${tripId}`)).status).toBe(204);
    expect((await send(friend.cookie, "GET", `/trips/${tripId}`)).status).toBe(404);
  });

  it("keeps a five-person ledger of 30 mixed bills exact, then settles to zero", async () => {
    const own = await user("L");
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Ledger", displayName: "A" })).json.id;
    for (const displayName of ["B", "C", "D", "E"]) await call(`/trips/${tripId}/guests`, own.cookie, "POST", { displayName });
    const view = async () => (await call(`/trips/${tripId}`, own.cookie)).json;
    const ids = ((await view()).members as { id: string }[]).map((m) => m.id);
    const add = (extra: object) => call(`/trips/${tripId}/expenses`, own.cookie, "POST", { id: randomUUID(), title: "Bill", paidBy: ids[0], split: { mode: "equal", members: ids }, ...extra });

    for (let i = 0; i < 30; i++) {
      const amount = 1001 + i * 137;
      const split = [
        { mode: "equal", members: ids.slice(0, 2 + (i % 4)) },
        { mode: "shares", weights: { [ids[0]!]: 1, [ids[1]!]: 2, [ids[2]!]: 3 } },
        { mode: "percent", basisPoints: { [ids[1]!]: 3333, [ids[3]!]: 6667 } },
      ][i % 3]!;
      const foreign = i % 5 === 0 ? { currency: "USD", rate: "83.1275" } : {};
      expect((await add({ amount, split, paidBy: ids[i % 5], ...foreign })).status, `bill ${i}`).toBe(201);
    }
    expect((await add({ amount: 100, currency: "USD" })).status).toBe(400); // rate missing
    expect((await add({ amount: 100, rate: "2" })).status).toBe(400); // rupees take no rate
    expect((await add({ amount: 100, currency: "JPY", rate: "0.55" })).status).toBe(400); // not offered

    let now = await view();
    await call(`/trips/${tripId}/expenses/${now.expenses[0].id}/void`, own.cookie, "POST", {});
    now = await view();
    for (const e of now.expenses as { amount: number; shares: Record<string, number> }[]) {
      expect(Object.values(e.shares).reduce((a, b) => a + b, 0)).toBe(e.amount);
    }
    const usd = (now.expenses as { currency: string; rate: string; originalAmount: number; amount: number }[]).find((e) => e.currency === "USD")!;
    expect([usd.rate, usd.amount]).toEqual(["83.1275", Math.round((usd.originalAmount * 831275) / 10000)]);
    expect(Object.values(now.balances as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(0);

    for (const t of now.transfers) expect(now.breakdown[`${t.from}:${t.to}`].reduce((sum: number, l: { amount: number }) => sum + l.amount, 0)).toBe(t.amount);
    for (const t of now.transfers) {
      expect((await call(`/trips/${tripId}/settlements`, own.cookie, "POST", { id: randomUUID(), ...t })).status).toBe(201);
    }
    const end = await view();
    expect(end.transfers).toEqual([]);
    expect(Object.values(end.balances as Record<string, number>).every((n) => n === 0)).toBe(true);
    expect(end.payments).toHaveLength(now.transfers.length);
  });

  it("keeps saved places, reviews and preferences to their owner", async () => {
    const ann = await user("Ann"), bob = await user("Bob");
    const send = (cookie: string, method: string, path: string, data?: unknown) =>
      app.request(`/v1${path}`, { method, headers: { cookie, origin: ORIGIN, ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });
    await pool.query(`INSERT INTO places (osm_id, osm_type, category, name, geom, tags) VALUES (40001, 'n', 'restaurant', 'Fish Shack', ST_SetSRID(ST_MakePoint(71, 11), 4326)::geography,
      '{"website": "javascript:alert(1)", "phone": "call me", "cuisine": "sea_food"}') ON CONFLICT DO NOTHING`);
    const id = (await pool.query<{ id: string }>("SELECT id FROM places WHERE osm_id = 40001")).rows[0]!.id;
    const get = async (path: string, cookie = "") => (await send(cookie, "GET", path)).json() as Promise<Record<string, unknown>>;

    expect(await get(`/places/${id}`)).toMatchObject({ name: "Fish Shack", website: null, phone: null, details: [["Cuisine", "sea food"]], reviewCount: 0 });
    expect(await get("/places/near?lat=11&lng=71&name=fish%20shack")).toEqual({ id });
    expect((await send("", "GET", `/places/${randomUUID()}`)).status).toBe(404);
    for (const path of ["/me/preferences", "/me/saved", "/me/summary", `/me/places/${id}`]) expect((await send("", "GET", path)).status, path).toBe(401);

    const prefs = { traveller: "friends", interests: ["restaurant"], budget: "low", transport: "bike" };
    expect((await send(ann.cookie, "PUT", "/me/preferences", { ...prefs, role: "admin" })).status).toBe(400);
    expect((await send(ann.cookie, "PUT", "/me/preferences", prefs)).status).toBe(204);
    expect((await send(ann.cookie, "PUT", `/me/saved/${id}`)).status).toBe(204);
    expect((await send(ann.cookie, "PUT", `/me/saved/${randomUUID()}`)).status).toBe(400);
    expect((await send(ann.cookie, "PUT", `/me/places/${id}/review`, { rating: 9 })).status).toBe(400);
    expect((await send(ann.cookie, "PUT", `/me/places/${id}/review`, { rating: 4, body: "Good fish" })).status).toBe(204);
    expect((await send(bob.cookie, "PUT", `/me/places/${id}/review`, { rating: 2 })).status).toBe(204);
    await send(bob.cookie, "DELETE", `/me/places/${id}/review`); // Bob's own only

    expect(await get("/me/preferences", ann.cookie)).toEqual({ preferences: prefs });
    expect(await get("/me/preferences", bob.cookie)).toEqual({ preferences: null });
    expect(await get("/me/saved", bob.cookie)).toEqual({ places: [] });
    expect(await get(`/me/places/${id}`, ann.cookie)).toEqual({ saved: true, review: { id: expect.any(String), rating: 4, body: "Good fish" }, trips: [] });
    const shown = await get(`/places/${id}`);
    expect(shown).toMatchObject({ rating: 4, reviewCount: 1, stars: [0, 0, 0, 1, 0], reviews: [{ author: "Ann", rating: 4, body: "Good fish" }] });
    expect(JSON.stringify(shown)).not.toContain(ann.email);
    expect(await get("/me/summary", ann.cookie)).toEqual({ saved: 1, trips: [] });
  });

  it("finds listings and locations, and still answers when the location service fails", async () => {
    await pool.query("INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (50001, 'n', 'stay', 'Zyx 100% Lodge', ST_SetSRID(ST_MakePoint(72, 12), 4326)::geography) ON CONFLICT DO NOTHING");
    const net = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify([{ display_name: "Zyxville, Goa, India", lat: "15.5", lon: "73.8" }])));
    const find = async (q: string) => (await app.request(`/v1/search?${new URLSearchParams({ q, lat: "12", lng: "72" })}`)).json() as Promise<{ places: { name: string }[]; locations: object[]; locationsUnavailable: boolean }>;

    const first = await find("zyx 100%");
    expect(first.places.map((p) => p.name)).toEqual(["Zyx 100% Lodge"]);
    expect(first.locations).toEqual([{ name: "Zyxville", detail: "Goa, India", lat: 15.5, lng: 73.8 }]);
    await find("ZYX 100%"); // same words: answered from memory
    expect(net).toHaveBeenCalledTimes(1);
    expect(String(net.mock.calls[0]![0])).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?/);

    resetLimits();
    net.mockRejectedValue(new Error("offline"));
    expect(await find("zyx")).toMatchObject({ places: [{ name: "Zyx 100% Lodge" }], locations: [], locationsUnavailable: true });
    net.mockRestore();
    expect((await app.request("/v1/search?q=z&lat=0&lng=0")).status).toBe(400);
  });

  it("lists well reviewed places first, poorly reviewed last, and suggests names while typing", async () => {
    for (const [n, name] of [[60001, "Qrs Near Poor"], [60002, "Qrs Middle Unrated"], [60003, "Qrs Far Good"]] as const) {
      await pool.query("INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES ($1, 'n', 'viewpoint', $2, ST_SetSRID(ST_MakePoint(73 + ($1::bigint - 60000) * 0.01, 13), 4326)::geography) ON CONFLICT DO NOTHING", [n, name]);
    }
    const critic = await user("Critic");
    const rate = async (osm: number, rating: number) => {
      const id = (await pool.query<{ id: string }>("SELECT id FROM places WHERE osm_id = $1", [osm])).rows[0]!.id;
      await pool.query("INSERT INTO reviews (place_id, user_id, rating) SELECT $1, id, $3 FROM users WHERE email = $2", [id, critic.email, rating]);
    };
    await rate(60001, 1);
    await rate(60003, 5);
    const list = (await (await app.request("/v1/discover?lat=13&lng=73&category=viewpoint")).json()) as { places: { name: string; rating: number | null }[] };
    expect(list.places.map((p) => [p.name, p.rating])).toEqual([["Qrs Far Good", 5], ["Qrs Middle Unrated", null], ["Qrs Near Poor", 1]]);

    const net = vi.spyOn(globalThis, "fetch");
    const hints = (await (await app.request("/v1/suggest?q=qrs%20m&lat=13&lng=73")).json()) as { places: { name: string }[] };
    expect(hints.places.map((p) => p.name)).toEqual(["Qrs Middle Unrated"]);
    expect(net).not.toHaveBeenCalled(); // typing must never reach the location service
    net.mockRestore();
  });

  it("filters by opening and listed details, sorts by distance, and keeps a stop's time", async () => {
    for (const [n, name, tags] of [[61001, "Fil Always", { opening_hours: "24/7", wheelchair: "yes" }], [61002, "Fil Plain", {}]] as const) {
      await pool.query("INSERT INTO places (osm_id, osm_type, category, name, geom, tags) VALUES ($1, 'n', 'viewpoint', $2, ST_SetSRID(ST_MakePoint(73 + ($1::bigint - 61000) * 0.01, 14), 4326)::geography, $3) ON CONFLICT DO NOTHING", [n, name, JSON.stringify(tags)]);
    }
    const names = async (extra: string) => ((await (await app.request(`/v1/discover?lat=14&lng=73.02&category=viewpoint&${extra}`)).json()) as { places: { id: string; name: string }[] }).places.map((p) => p.name);
    expect(await names("wheelchair=1")).toEqual(["Fil Always"]);
    expect(await names("open_now=1")).toEqual(["Fil Always"]);
    expect(await names("closed_now=1")).toEqual([]);
    expect(await names("sort=nearest")).toEqual(["Fil Plain", "Fil Always"]);

    const planner = await user("Planner");
    const made = (await (await send(planner.cookie, "POST", "/trips", { name: "Times", displayName: "Planner" })).json()) as { id: string };
    const placeId = (await pool.query<{ id: string }>("SELECT id FROM places WHERE osm_id = 61001")).rows[0]!.id;
    await send(planner.cookie, "POST", `/trips/${made.id}/items`, { placeId, day: 0 });
    const items = async () => ((await (await send(planner.cookie, "GET", `/trips/${made.id}`)).json()) as { items: { id: string; time: string | null; lat: number }[] }).items;
    const [stop] = await items();
    expect((await send(planner.cookie, "PATCH", `/trips/${made.id}/items/${stop!.id}`, { time: "25:00" })).status).toBe(400);
    expect((await send(planner.cookie, "PATCH", `/trips/${made.id}/items/${stop!.id}`, { time: "09:30" })).status).toBe(204);
    expect((await items())[0]).toMatchObject({ time: "09:30", lat: 14 });
  });

  it("returns a credited photo and never a link outside Wikimedia", async () => {
    const made = async (osm: number) => (await pool.query<{ id: string }>(
      "INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES ($1, 'n', 'viewpoint', 'Pho', ST_SetSRID(ST_MakePoint(73, 15), 4326)::geography) ON CONFLICT (osm_type, osm_id) DO UPDATE SET name = 'Pho' RETURNING id", [osm])).rows[0]!.id;
    const [id, id2] = [await made(62001), await made(62002)];
    const reply = (thumburl: string) => new Response(JSON.stringify({ query: { pages: { 1: { imageinfo: [{ mime: "image/jpeg", thumburl, descriptionurl: "https://commons.wikimedia.org/wiki/File:A.jpg", extmetadata: { Artist: { value: "<a href=x>Asha</a>" }, LicenseShortName: { value: "CC BY-SA 4.0" } } }] } } } }));
    const net = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(reply("https://thumb.wikimedia.org/a.jpg")).mockResolvedValue(reply("https://elsewhere.example/a.jpg"));
    const good = await (await app.request(`/v1/places/${id}/photo`)).json();
    expect(good).toEqual({ photo: { src: "https://thumb.wikimedia.org/a.jpg", page: "https://commons.wikimedia.org/wiki/File:A.jpg", credit: "Asha", license: "CC BY-SA 4.0", nearby: true } });
    expect(await (await app.request(`/v1/places/${id2}/photo`)).json()).toEqual({ photo: null, unavailable: true });
    // stored: asked again, it answers without going back to Wikimedia
    net.mockClear();
    expect(await (await app.request(`/v1/places/${id}/photo`)).json()).toEqual(good);
    expect(net).not.toHaveBeenCalled();
    net.mockRestore();
  });

  it("shows Google details only to a signed-in person, within the daily allowance", async () => {
    const id = (await pool.query<{ id: string }>(
      "INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (63001, 'n', 'restaurant', 'Cafe', ST_SetSRID(ST_MakePoint(73, 15), 4326)::geography) ON CONFLICT (osm_type, osm_id) DO UPDATE SET google_checked_at = NULL RETURNING id")).rows[0]!.id;
    expect((await app.request(`/v1/places/${id}/google`)).status).toBe(401);
    const { cookie } = await user("Gita");
    const ask = async () => (await app.request(`/v1/places/${id}/google`, { headers: { cookie } })).json();
    vi.stubEnv("GOOGLE_PLACES_API_KEY", ""); // a key in the shell must not reach Google from a test
    expect(await ask()).toEqual({ status: "off" });

    vi.stubEnv("GOOGLE_PLACES_API_KEY", "test-key");
    await pool.query("DELETE FROM google_usage");
    const reply = (value: unknown) => new Response(JSON.stringify(value));
    const net = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(reply({ places: [{ id: "ChIJabcdefghij" }] }))
      .mockResolvedValueOnce(reply({ displayName: { text: "Cafe" }, rating: 4.4, userRatingCount: 12, googleMapsUri: "https://elsewhere.example/x" }));
    expect(await ask()).toMatchObject({ status: "ok", name: "Cafe", rating: 4.4, ratingCount: 12, url: null, reviews: [] });
    expect(net).toHaveBeenCalledTimes(2);

    await pool.query("UPDATE google_usage SET calls = $1", [DAILY_CALLS]);
    net.mockClear();
    expect(await ask()).toEqual({ status: "limit" });
    expect(net).not.toHaveBeenCalled(); // the id was stored, and nothing paid was asked
    net.mockRestore();
    vi.unstubAllEnvs();
  });

  it("asks for a sign-in on every route that is not deliberately public", async () => {
    const open = ["/healthz", "/v1/discover", "/v1/search", "/v1/suggest", "/v1/places/", "/v1/auth/signup", "/v1/auth/verify", "/v1/auth/login", "/v1/auth/forgot", "/v1/auth/reset", "/v1/auth/passkey", "/v1/session-key"];
    const guarded = app.routes.filter((r) => r.method !== "ALL" && r.path.startsWith("/v1/") && !open.some((o) => r.path.startsWith(o)));
    expect(guarded.length).toBeGreaterThan(20);
    for (const route of guarded) {
      const res = await app.request(route.path.replace(/:\w+/g, randomUUID()), {
        method: route.method, headers: { origin: ORIGIN, "content-type": "application/json" }, body: route.method === "GET" ? undefined : "{}",
      });
      expect(`${route.method} ${route.path} ${res.status}`).toBe(`${route.method} ${route.path} 401`);
      resetLimits();
    }
    expect((await app.request("/healthz")).status).toBe(200);
  });

  it("needs the terms accepted, exports a person's own data, hides a thrice-reported review and purges old rows", async () => {
    expect((await call("/auth/signup", "", "POST", { email: `${randomUUID()}@example.com`, password: PASSWORD, name: "No" })).status).toBe(400);

    const author = await user("Writer");
    const placeId = (await pool.query<{ id: string }>(
      "INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (63001, 'n', 'viewpoint', 'Rep', ST_SetSRID(ST_MakePoint(73, 16), 4326)::geography) ON CONFLICT (osm_type, osm_id) DO UPDATE SET name = 'Rep' RETURNING id")).rows[0]!.id;
    await pool.query("DELETE FROM reviews WHERE place_id = $1", [placeId]);
    expect((await send(author.cookie, "PUT", `/me/places/${placeId}/review`, { rating: 1, body: "mine" })).status).toBe(204);
    const shown = async () => ((await (await app.request(`/v1/places/${placeId}`)).json()) as { reviews: { id: string }[] }).reviews;
    const [review] = await shown();
    expect((await send(author.cookie, "POST", `/me/reviews/${review!.id}/report`, { reason: "spam" })).status).toBe(404); // not your own
    for (const name of ["One", "Two", "Three"]) {
      expect(await shown()).toHaveLength(1);
      const reporter = await user(name);
      expect((await send(reporter.cookie, "POST", `/me/reviews/${review!.id}/report`, { reason: "abuse" })).status).toBe(204);
    }
    expect(await shown()).toHaveLength(0);
    // a reporter leaving does not bring the review back
    await pool.query("DELETE FROM review_reports WHERE review_id = $1 AND user_id = (SELECT user_id FROM review_reports WHERE review_id = $1 LIMIT 1)", [review!.id]);
    expect(await shown()).toHaveLength(0);

    const file = await send(author.cookie, "GET", "/account/export");
    expect((await send(author.cookie, "POST", "/account/export", {})).status).toBe(200);
    expect(file.headers.get("content-disposition")).toContain("attachment");
    const data = (await file.json()) as { account: { email: string }; reviews: unknown[] };
    expect([data.account.email, data.reviews.length]).toEqual([author.email, 1]);
    expect(JSON.stringify(data)).not.toContain("password");
    expect(data).toHaveProperty("payments", []);

    // a sign-up renewed with a live link is left alone, however old the account row is
    const renewed = (await pool.query<{ id: string }>("INSERT INTO users (email, name, created_at) VALUES ($1, 'Again', now() - interval '8 days') RETURNING id", [`${randomUUID()}@example.com`])).rows[0]!.id;
    await pool.query("INSERT INTO email_tokens (user_id, id_hash, expires_at) VALUES ($1, gen_random_uuid()::text::bytea, now() + interval '1 hour')", [renewed]);
    await purge();
    expect((await pool.query("SELECT 1 FROM users WHERE id = $1", [renewed])).rowCount).toBe(1);

    await pool.query("INSERT INTO users (email, name, created_at) VALUES ($1, 'Old', now() - interval '8 days')", [`${randomUUID()}@example.com`]);
    expect((await purge()).accounts).toBeGreaterThan(0);
    expect((await send(author.cookie, "GET", "/auth/me")).status).toBe(200);
  });

  it("signs in with a passkey, once per challenge, and only while the passkey exists", async () => {
    const me = await user("Key");
    const device = fakeDevice();
    expect((await call("/account/passkeys/options", me.cookie, "POST", { password: "not my password" })).status).toBe(403);
    const made = await call("/account/passkeys/options", me.cookie, "POST", { password: PASSWORD });
    const added = await call("/account/passkeys", `${me.cookie}; ${cookies(made, "__Host-wa")}`, "POST", { name: "Phone", response: device.create(made.json.challenge) });
    expect(added.status).toBe(201);

    const ask = async () => {
      const res = await call("/auth/passkey/options", "", "POST", {});
      return { cookie: cookies(res, "__Host-wa")!, challenge: res.json.challenge as string };
    };
    const first = await ask();
    const answer = { response: device.get(first.challenge) };
    const signedIn = await call("/auth/passkey", first.cookie, "POST", answer);
    expect([signedIn.status, signedIn.json.name]).toEqual([200, "Key"]);
    expect((await call("/auth/me", cookies(signedIn, "__Host-sid")!)).status).toBe(200);
    expect((await call("/auth/passkey", first.cookie, "POST", answer)).status).toBe(401); // the challenge is spent

    const second = await ask();
    expect((await call("/auth/passkey", second.cookie, "POST", { response: fakeDevice().get(second.challenge) })).status).toBe(401);

    expect((await call(`/account/passkeys/${device.id}`, me.cookie, "DELETE")).status).toBe(204);
    const third = await ask();
    expect((await call("/auth/passkey", third.cookie, "POST", { response: device.get(third.challenge, 2) })).status).toBe(401);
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

  it("gives members their trips with dates and balances, and nobody else", async () => {
    const own = await user("O"), outsider = await user("X");
    const make = (dates: object) => call("/trips", own.cookie, "POST", { name: "Dated", displayName: "Own", ...dates });
    expect((await make({ startsOn: "2027-01-02" })).status).toBe(400);
    expect((await make({ startsOn: "2027-01-02", endsOn: "2027-01-01" })).status).toBe(400);
    const tripId = (await make({ startsOn: "2027-01-02", endsOn: "2027-01-04" })).json.id;
    const view = await call(`/trips/${tripId}/view`, own.cookie, "POST", {});
    expect(view.json.trip).toMatchObject({ startsOn: "2027-01-02", endsOn: "2027-01-04" });
    expect((await call("/trips/view", own.cookie, "POST", {})).json.trips).toEqual([expect.objectContaining({ id: tripId, net: 0 })]);
    expect((await call("/trips/view", outsider.cookie, "POST", {})).json.trips).toEqual([]);
    expect((await call(`/trips/${tripId}/view`, outsider.cookie, "POST", {})).status).toBe(404);
    expect((await call("/trips/view", "", "POST", {})).status).toBe(401);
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

describe("signed-in devices", () => {
  it("lists your sessions and removes only your own", async () => {
    const me = await user("devices");
    const other = await user("stranger");
    const list = async (cookie: string) => (await call("/account/sessions", cookie)).json.sessions as { id: string; current: boolean; client: string }[];
    const [mine] = await list(me.cookie);
    expect(mine).toMatchObject({ current: true, client: "web" });
    expect((await call(`/account/sessions/${mine!.id}`, other.cookie, "DELETE")).status).toBe(204);
    expect(await list(me.cookie)).toHaveLength(1);
    expect((await call("/account/sessions/nonsense", me.cookie, "DELETE")).status).toBe(400);
    expect((await call(`/account/sessions/${mine!.id}`, me.cookie, "DELETE")).status).toBe(204);
    expect((await call("/account/sessions", me.cookie)).status).toBe(401);
  });
});

describe("two things at once, and input at its limits", () => {
  const passkey = async (cookie: string) => {
    const made = await call("/account/passkeys/options", cookie, "POST", { password: PASSWORD });
    const device = fakeDevice();
    const both = `${cookie}; ${cookies(made, "__Host-wa")}`;
    return () => call("/account/passkeys", both, "POST", { name: "Phone", response: device.create(made.json.challenge) });
  };
  const idOf = async (email: string) => (await pool.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email])).rows[0]!.id;
  const pause = () => new Promise((done) => setTimeout(done, 1000));

  /** A password reset that has changed the credential but not committed, with `start` arriving meanwhile. */
  async function duringReset(userId: string, start: () => Promise<{ status: number }>) {
    const reset = await pool.connect();
    try {
      await reset.query("BEGIN");
      await reset.query("UPDATE user_credentials SET password_hash = 'changed.changed' WHERE user_id = $1", [userId]);
      const running = start();
      await pause();
      await reset.query("DELETE FROM sessions WHERE user_id = $1", [userId]);
      await reset.query("COMMIT");
      return (await running).status;
    } finally {
      reset.release();
    }
  }

  it("lets no password change, deletion or new passkey overtake a password reset", async () => {
    const a = await user("Change"), b = await user("Gone"), c = await user("Adding");
    const [ida, idb, idc] = await Promise.all([idOf(a.email), idOf(b.email), idOf(c.email)]);
    expect(await duringReset(ida, () => call("/account/password", a.cookie, "POST", { current: PASSWORD, password: "another long passphrase 42" }))).toBe(403);
    expect((await pool.query("SELECT 1 FROM user_credentials WHERE user_id = $1 AND password_hash = 'changed.changed'", [ida])).rowCount).toBe(1);
    expect(await duringReset(idb, () => call("/account/delete", b.cookie, "POST", { password: PASSWORD }))).toBe(403);
    expect((await pool.query("SELECT 1 FROM users WHERE id = $1", [idb])).rowCount).toBe(1);
    const add = await passkey(c.cookie);
    expect(await duringReset(idc, add)).toBe(401);
    expect((await pool.query("SELECT 1 FROM passkeys WHERE user_id = $1", [idc])).rowCount).toBe(0);
  });

  it("leaves no trip without an owner when the owner and the heir delete their accounts together", async () => {
    const [own, heir] = [await user("Own"), await user("Heir")];
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Shared", displayName: "Own" })).json.id;
    const { token } = (await call(`/trips/${tripId}/invite`, own.cookie, "POST", { minutes: 30 })).json;
    expect((await call("/join", heir.cookie, "POST", { token, displayName: "Heir" })).status).toBeLessThan(300);
    const waiting = async (n: number) => {
      for (let i = 0; i < 100; i++) {
        if ((await pool.query("SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")).rows.length >= n) return;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error("the deletion never reached the lock");
    };
    const remove = (cookie: string) => call("/account/delete", cookie, "POST", { password: PASSWORD });
    // the heir's row is held, so the owner's deletion stops at the handover while the heir's starts
    const held = await pool.connect();
    let both: ReturnType<typeof remove>[];
    try {
      await held.query("BEGIN");
      await held.query("SELECT 1 FROM trip_members WHERE trip_id = $1 AND role <> 'owner' FOR UPDATE", [tripId]);
      both = [remove(own.cookie)];
      await waiting(1);
      both.push(remove(heir.cookie));
      await waiting(2);
    } finally {
      await held.query("COMMIT");
      held.release();
    }
    expect((await Promise.all(both)).map((r) => r.status)).toEqual([204, 204]);
    expect((await pool.query("SELECT 1 FROM trips WHERE id = $1", [tripId])).rowCount).toBe(0);
  });

  it("keeps the passkey and saved-place limits when two arrive together", async () => {
    const me = await user("Limits");
    const userId = await idOf(me.email);
    await pool.query("INSERT INTO passkeys (id, user_id, public_key, counter, name) SELECT $1::text || n, $1::uuid, '\\x00', 0, 'old' FROM generate_series(1, 9) n", [userId]);
    const [first, second] = [await passkey(me.cookie), await passkey(me.cookie)];
    expect((await Promise.all([first(), second()])).map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await pool.query("SELECT 1 FROM passkeys WHERE user_id = $1", [userId])).rowCount).toBe(10);

    const places = (await pool.query<{ id: string }>(
      `INSERT INTO places (osm_id, osm_type, category, name, geom) SELECT 80000 + n, 'n', 'atm', 'Cap', ST_SetSRID(ST_MakePoint(10, 10), 4326)::geography
         FROM generate_series(1, 201) n ON CONFLICT (osm_type, osm_id) DO UPDATE SET name = 'Cap' RETURNING id`)).rows.map((r) => r.id);
    await pool.query("INSERT INTO saved_places (user_id, place_id) SELECT $1, unnest($2::uuid[])", [userId, places.slice(0, 199)]);
    const saves = await Promise.all(places.slice(199).map((id) => call(`/me/saved/${id}`, me.cookie, "PUT")));
    expect(saves.map((r) => r.status).sort()).toEqual([204, 409]);
  });

  it("passes a deleted owner's trip to a member, and reports money and websites honestly", async () => {
    const own = await user("Leaver"), friend = await user("Heir");
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Handed on", displayName: "L" })).json.id;
    const invite = (await call(`/trips/${tripId}/invite`, own.cookie, "POST", { minutes: 30 })).json;
    await call("/join", friend.cookie, "POST", { token: invite.token, displayName: "H" });
    const members = (await call(`/trips/${tripId}`, own.cookie)).json.members as { id: string; role: string }[];
    const [ownerId, friendId] = ["owner", "member"].map((role) => members.find((m) => m.role === role)!.id);

    const huge = await call(`/trips/${tripId}/expenses`, own.cookie, "POST",
      { id: randomUUID(), title: "Too big", amount: 100_000_000_000, currency: "USD", rate: "999999", paidBy: ownerId, split: { mode: "equal", members: [ownerId] } });
    expect(huge.status).toBe(400);

    expect((await call(`/trips/${tripId}/settlements`, friend.cookie, "POST", { id: randomUUID(), from: friendId, to: ownerId, amount: 500 })).status).toBe(201);
    const file = (await call("/account/export", friend.cookie)).json;
    expect(file.payments).toMatchObject([{ trip: "Handed on", direction: "paid", base_amount_minor: "500" }]);

    expect((await call("/account/delete", own.cookie, "POST", { password: PASSWORD })).status).toBe(204);
    expect((await call(`/trips/${tripId}`, friend.cookie, "PATCH", { name: "Mine now" })).status).toBe(204);

    await pool.query(`INSERT INTO places (osm_id, osm_type, category, name, geom, tags) VALUES
      (81001, 'n', 'atm', 'Real site', ST_SetSRID(ST_MakePoint(72, 12), 4326)::geography, '{"website": "example.org"}'),
      (81002, 'n', 'atm', 'Bad site', ST_SetSRID(ST_MakePoint(72, 12), 4326)::geography, '{"website": "javascript:alert(1)"}')
      ON CONFLICT (osm_type, osm_id) DO NOTHING`);
    const found = JSON.stringify((await call("/discover?category=atm&lng=72&lat=12&radius=2000&website=1")).json);
    expect([found.includes("Real site"), found.includes("Bad site")]).toEqual([true, false]);
  });
  it("lets a guest be added while someone is joining", async () => {
    const own = await user("Host"), friend = await user("Joiner");
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Busy", displayName: "H" })).json.id;
    const invite = (await call(`/trips/${tripId}/invite`, own.cookie, "POST", { minutes: 30 })).json;
    // what adding a guest does: the trip lock first, then a row that points at the trip
    const adding = await pool.connect();
    try {
      await adding.query("BEGIN");
      await adding.query("SELECT pg_advisory_xact_lock(hashtext($1))", [tripId]);
      const joining = call("/join", friend.cookie, "POST", { token: invite.token, displayName: "J" });
      await pause();
      await adding.query("INSERT INTO trip_members (trip_id, display_name, role) VALUES ($1, 'Guest', 'guest')", [tripId]);
      await adding.query("COMMIT");
      expect((await joining).status).toBe(200);
    } finally {
      adding.release();
    }

  });

  it("hides a review that three people report at the same moment", async () => {
    const writer = await user("Writer"), others = [await user("R1"), await user("R2"), await user("R3")];
    const placeId = (await pool.query<{ id: string }>(
      "INSERT INTO places (osm_id, osm_type, category, name, geom) VALUES (82001, 'n', 'atm', 'Reported', ST_SetSRID(ST_MakePoint(11, 11), 4326)::geography) ON CONFLICT (osm_type, osm_id) DO UPDATE SET name = 'Reported' RETURNING id")).rows[0]!.id;
    const review = (await pool.query<{ id: string }>("INSERT INTO reviews (place_id, user_id, rating) VALUES ($1, $2, 1) RETURNING id", [placeId, await idOf(writer.email)])).rows[0]!.id;
    const reports = await Promise.all(others.map((o) => call(`/me/reviews/${review}/report`, o.cookie, "POST", { reason: "spam" })));
    expect(reports.map((r) => r.status)).toEqual([204, 204, 204]);
    expect((await pool.query("SELECT 1 FROM reviews WHERE id = $1 AND hidden_at IS NOT NULL", [review])).rowCount).toBe(1);
  });

  it("names the newest like payment even after a hundred others", async () => {
    const own = await user("Ledger");
    const tripId = (await call("/trips", own.cookie, "POST", { name: "Long", displayName: "A" })).json.id;
    for (const displayName of ["B", "C", "D"]) await call(`/trips/${tripId}/guests`, own.cookie, "POST", { displayName });
    const members = (await call(`/trips/${tripId}`, own.cookie)).json.members as { id: string; name: string }[];
    const [a, b, x, y] = ["A", "B", "C", "D"].map((n) => members.find((m) => m.name === n)!.id);
    const bill = () => call(`/trips/${tripId}/expenses`, own.cookie, "POST", { id: randomUUID(), title: "Tea", amount: 200, paidBy: a, split: { mode: "equal", members: [a, b] } });
    await bill();
    const paid = randomUUID();
    const first = await call(`/trips/${tripId}/settlements`, own.cookie, "POST", { id: paid, from: b, to: a, amount: 100 });
    expect([first.status, first.json]).toEqual([201, { id: paid }]);
    // a hundred newer payments between two others push it off the listed history
    await pool.query(`INSERT INTO settlements (id, trip_id, from_member, to_member, base_amount_minor, created_at)
      SELECT gen_random_uuid(), $1, $2, $3, 1, now() + n * interval '1 second' FROM generate_series(1, 100) n`, [tripId, x, y]);
    await bill(); // the same debt again
    const view = (await call(`/trips/${tripId}`, own.cookie)).json;
    expect(view.payments.some((p: { id: string }) => p.id === paid)).toBe(false);
    expect(view.lastPaid[`${b}:${a}:100`]).toBe(paid);
  });

  // Last: it signs out and locks every account in the test database, as it does on a restored backup.
  it("repeats on a restored copy what was revoked after the backup", async () => {
    const owner = await user("Owner"), friend = await user("Friend"), gone = await user("Gone");
    const [ownerId, goneId] = [await idOf(owner.email), await idOf(gone.email)];
    const make = async (name: string) => (await call("/trips", owner.cookie, "POST", { name, displayName: "O" })).json.id as string;
    const join = async (tripId: string, cookie: string, displayName: string) => {
      const { token } = (await call(`/trips/${tripId}/invite`, owner.cookie, "POST", { minutes: 30 })).json;
      expect((await call("/join", cookie, "POST", { token, displayName })).status).toBeLessThan(300);
    };
    const kept = await make("Kept"), dropped = await make("Dropped");
    await join(kept, friend.cookie, "F");
    await join(kept, gone.cookie, "G");
    const member = async (name: string) => (await pool.query<{ id: string }>("SELECT id FROM trip_members WHERE trip_id = $1 AND display_name = $2", [kept, name])).rows[0]!.id;
    const friendMember = await member("F"), goneMember = await member("G");
    // F and G are named in a bill, so their rows must stay; the guest is not, and goes as the app would remove it
    const guest = (await pool.query<{ id: string }>("INSERT INTO trip_members (trip_id, display_name) VALUES ($1, 'Guest') RETURNING id", [kept])).rows[0]!.id;
    const bill = { id: randomUUID(), title: "Cab", amount: 300, paidBy: await member("O"), split: { mode: "equal", members: [friendMember, goneMember] } };
    expect((await call(`/trips/${kept}/expenses`, owner.cookie, "POST", bill)).status).toBe(201);
    const hash = async (id: string) => (await pool.query<{ password_hash: string }>("SELECT password_hash FROM user_credentials WHERE user_id = $1", [id])).rows[0]!.password_hash;
    const revocation = (user_id: string, action: string, target: string | null) => ({ user_id, action, target, request_id: null, at: new Date() });
    const live = {
      owners: [],
      passwords: [{ user_id: ownerId, password_hash: await hash(ownerId), verified_at: new Date() }],
      revocations: [revocation(ownerId, "trip.member.remove", friendMember), revocation(ownerId, "trip.member.remove", goneMember), revocation(ownerId, "trip.member.remove", guest), revocation(ownerId, "trip.delete", dropped), revocation(goneId, "account.delete", null)],
    };
    await afterRestore(live);
    await afterRestore(live); // a second run changes and logs nothing more

    const sign = (email: string) => call("/auth/login", "", "POST", { email, password: PASSWORD });
    expect((await call("/trips", owner.cookie)).status).toBe(401);
    expect((await sign(friend.email)).status).toBe(401); // no live password to keep
    const again = await sign(owner.email);
    expect(again.status).toBe(200);
    expect((await call("/trips", again.cookie)).json.trips.map((t: { id: string }) => t.id)).toEqual([kept]);
    expect((await pool.query("SELECT user_id FROM trip_members WHERE id = $1", [friendMember])).rows).toEqual([{ user_id: null }]);
    expect((await pool.query("SELECT 1 FROM users WHERE id = $1", [goneId])).rowCount).toBe(0);
    expect((await pool.query("SELECT display_name FROM trip_members WHERE trip_id = $1 AND role <> 'owner' ORDER BY 1", [kept])).rows).toEqual([{ display_name: "F" }, { display_name: "Former member" }]);
    expect((await pool.query("SELECT 1 FROM audit_log WHERE user_id = $1 AND action = 'account.delete'", [goneId])).rowCount).toBe(1);
  });

  it.each(["never had them", "had them unconfirmed"])("gives a restored trip to the heir the live database chose, when the backup %s", async (backup) => {
    const missing = backup === "never had them";
    const owner = await user("Leaver"), heir = await user("Heir");
    const [ownerId, heirId] = [await idOf(owner.email), await idOf(heir.email)];
    const tripId = (await call("/trips", owner.cookie, "POST", { name: "Passed", displayName: "O" })).json.id as string;
    const { token } = (await call(`/trips/${tripId}/invite`, owner.cookie, "POST", { minutes: 30 })).json;
    await call("/join", heir.cookie, "POST", { token, displayName: "H" });
    const hand = async (to: string) => {
      await pool.query("UPDATE trip_members SET role = CASE WHEN user_id = $2 THEN 'owner'::member_role ELSE 'member'::member_role END WHERE trip_id = $1", [tripId, to]);
      await pool.query("UPDATE trips SET owner_id = $2 WHERE id = $1", [tripId, to]);
    };
    // the live database: the owner deleted their account and the heir holds the trip
    await hand(heirId);
    await pool.query("INSERT INTO audit_log (user_id, action) VALUES ($1, 'account.delete')", [ownerId]);
    await pool.query("UPDATE trip_members SET upi_id = 'old@upi' WHERE trip_id = $1 AND user_id = $2", [tripId, heirId]);
    const live = await readLive(process.env.DATABASE_URL!, true);
    // the backup: from before the heir signed up, or before they confirmed their address
    await hand(ownerId);
    await pool.query("DELETE FROM audit_log WHERE user_id = $1", [ownerId]);
    if (missing) {
      await pool.query("DELETE FROM trip_members WHERE trip_id = $1 AND user_id = $2", [tripId, heirId]);
      await pool.query("DELETE FROM users WHERE id = $1", [heirId]);
      // and the heir's address then belonged to an account that was deleted before they signed up
      const stale = randomUUID();
      await pool.query("INSERT INTO users (id, email, name, verified_at) VALUES ($1, $2, 'Stale', now())", [stale, heir.email.toLowerCase()]);
      live.revocations.push({ user_id: stale, action: "account.delete", target: null, request_id: null, at: new Date() });
    } else {
      await pool.query("UPDATE users SET verified_at = NULL WHERE id = $1", [heirId]);
    }

    // what a person is shown before agreeing to it after a break-in
    expect(await handovers(live)).toContainEqual({ trip: tripId, to: heirId, email: heir.email.toLowerCase() });
    // a trip the live database no longer has is listed too: the replay decides about it from the backup
    expect(await handovers({ ...live, owners: [] })).toContainEqual({ trip: tripId, to: null, email: null });
    await afterRestore(live);

    expect((await pool.query("SELECT owner_id FROM trips WHERE id = $1", [tripId])).rows).toEqual([{ owner_id: heirId }]);
    expect((await pool.query("SELECT user_id, role, display_name FROM trip_members WHERE trip_id = $1 ORDER BY display_name", [tripId])).rows)
      .toEqual([{ user_id: null, role: "member", display_name: "Former member" }, { user_id: heirId, role: "owner", display_name: "H" }]);
    expect((await call("/auth/login", "", "POST", { email: heir.email, password: PASSWORD })).status).toBe(200);
    expect((await pool.query("SELECT 1 FROM trip_members WHERE trip_id = $1 AND upi_id IS NOT NULL", [tripId])).rowCount).toBe(0);
  });

  it("checks ownership again after waiting to remove someone", async () => {
    const owner = await user("Stale"), heir = await user("Next");
    const tripId = (await call("/trips", owner.cookie, "POST", { name: "Handed", displayName: "O" })).json.id as string;
    const { token } = (await call(`/trips/${tripId}/invite`, owner.cookie, "POST", { minutes: 30 })).json;
    await call("/join", heir.cookie, "POST", { token, displayName: "H" });
    const guest = (await pool.query<{ id: string }>("INSERT INTO trip_members (trip_id, display_name, role) VALUES ($1, 'G', 'guest') RETURNING id", [tripId])).rows[0]!.id;
    const holder = await pool.connect();
    let removal: ReturnType<typeof call> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtext($1))", [tripId]);
      removal = call(`/trips/${tripId}/members/${guest}`, owner.cookie, "DELETE");
      // only then has it passed the first check, so what refuses it can only be the second one
      await vi.waitFor(async () => expect((await pool.query("SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted")).rowCount).toBe(1), { timeout: 5000 });
      await holder.query("UPDATE trip_members SET role = 'member' WHERE trip_id = $1 AND user_id = $2", [tripId, await idOf(owner.email)]);
      await holder.query("COMMIT");
      expect((await removal).status).toBe(403);
    } finally {
      await holder.query("ROLLBACK"); // does nothing after the commit; frees the lock when something above failed
      holder.release();
      await removal;
    }
  });

  it("logs a removed member and a deleted trip, which a restore relies on", async () => {
    const owner = await user("Logs"), friend = await user("LogsFriend");
    const ownerId = await idOf(owner.email);
    const tripId = (await call("/trips", owner.cookie, "POST", { name: "Logged", displayName: "O" })).json.id;
    const { token } = (await call(`/trips/${tripId}/invite`, owner.cookie, "POST", { minutes: 30 })).json;
    await call("/join", friend.cookie, "POST", { token, displayName: "F" });
    const memberId = (await pool.query<{ id: string }>("SELECT id FROM trip_members WHERE trip_id = $1 AND role <> 'owner'", [tripId])).rows[0]!.id;
    expect((await call(`/trips/${tripId}/members/${memberId}`, owner.cookie, "DELETE")).status).toBe(204);
    expect((await call(`/trips/${tripId}`, owner.cookie, "DELETE")).status).toBe(204);
    const logged = await pool.query("SELECT action, target FROM audit_log WHERE user_id = $1 AND action LIKE 'trip.%' AND target = ANY($2) ORDER BY id", [ownerId, [memberId, tripId]]);
    expect(logged.rows).toEqual([{ action: "trip.member.remove", target: memberId }, { action: "trip.delete", target: tripId }]);
  });
});

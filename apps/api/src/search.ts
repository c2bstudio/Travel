// One search box: listings by name from our database, towns and addresses from OpenStreetMap's Nominatim.
import { Hono } from "hono";
import { z } from "zod";
import { pool } from "./db";
import { limit, perIp, Problem, type Env } from "./http";

const Query = z.strictObject({
  q: z.string().trim().min(2).max(80),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

type Location = { name: string; detail: string; lat: number; lng: number };
const Answer = z.array(z.object({ display_name: z.string(), lat: z.coerce.number().min(-90).max(90), lon: z.coerce.number().min(-180).max(180) }));

// shortcut: kept in this process. Share it (Redis) and use a paid or self-hosted geocoder before real traffic.
const cache = new Map<string, Location[]>();

/** null when the service cannot be asked right now. Its usage policy: one request a second, identify the app, cache. */
async function locations(q: string): Promise<Location[] | null> {
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    limit("nominatim", 1, 1000);
    // the address is fixed; only the search words come from the person
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q, format: "jsonv2", limit: "5", "accept-language": "en" })}`, {
      headers: { "user-agent": "Trailmate/0.1", referer: process.env.APP_ORIGIN ?? "http://localhost:8787" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const found = Answer.parse(await res.json()).map((r) => {
      const [name = "", ...rest] = r.display_name.split(", ");
      return { name: name.slice(0, 120), detail: rest.join(", ").slice(0, 160), lat: r.lat, lng: r.lon };
    });
    if (cache.size >= 500) cache.delete(cache.keys().next().value!);
    cache.set(key, found);
    return found;
  } catch {
    return null; // listings still come back
  }
}

/** Our own listings by name: those that start with the words first, then the nearest. */
async function listings({ q, lat, lng }: z.infer<typeof Query>) {
  const escaped = q.replace(/[\\%_]/g, "\\$&");
  const found = await pool.query(
    `SELECT id, name, category, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng
       FROM places WHERE name ILIKE $1
      ORDER BY (name ILIKE $2) DESC, ST_Distance(geom, ST_SetSRID(ST_MakePoint($3, $4), 4326)::geography), id LIMIT 10`,
    [`%${escaped}%`, `${escaped}%`, lng, lat],
  );
  return found.rows;
}

function read(input: Record<string, string | undefined>) {
  const parsed = Query.safeParse(input);
  if (!parsed.success) throw new Problem(400, "Type at least two letters");
  return parsed.data;
}

export const search = new Hono<Env>()
  // while typing: our database only. The location service does not allow a request per keystroke.
  .get("/suggest", perIp("suggest", 180), async (c) => c.json({ places: await listings(read(c.req.query())) }))
  .get("/search", perIp("search", 30), async (c) => {
  const query = read(c.req.query());
  const [places, found] = await Promise.all([listings(query), locations(query.q)]);
  return c.json({ places, locations: found ?? [], locationsUnavailable: found === null });
});

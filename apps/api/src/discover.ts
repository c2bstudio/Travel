import { Hono } from "hono";
import { z } from "zod";
import { explain, rank, WEIGHTS, type Candidate, type Category } from "@trailmate/shared";
import { pool } from "./db";
import { perIp, Problem, type Env } from "./http";

const Query = z.strictObject({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().int().min(200).max(50_000).default(10_000),
  category: z.enum(Object.keys(WEIGHTS) as [Category, ...Category[]]),
  q: z.string().trim().max(60).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

type Row = { id: string; name: string; lat: number; lng: number; distance: number; tags: Record<string, string> };

export const discover = new Hono<Env>().get("/discover", perIp("discover", 60), async (c) => {
  const parsed = Query.safeParse(c.req.query());
  if (!parsed.success) throw new Problem(400, "Check the search values");
  const f = parsed.data;
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  // shortcut: ranks the 500 nearest matches; dense areas beyond that need ranking in SQL.
  const found = await pool.query<Row>(
    `SELECT id, name, tags, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng,
            ST_Distance(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) AS distance
       FROM places
      WHERE category = $3 AND name IS NOT NULL
        AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $4)
        AND ($5::text IS NULL OR name ILIKE $5)
      ORDER BY distance LIMIT 500`,
    [f.lng, f.lat, f.category, f.radius, like],
  );
  const items: (Candidate & Row)[] = found.rows.map((r) => ({
    ...r,
    distanceM: r.distance,
    openNow: r.tags.opening_hours === "24/7" ? true : undefined, // other formats stay unknown
  }));
  const places = rank(items, f.category)
    .slice(0, f.limit)
    .map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      distanceM: Math.round(p.distanceM!),
      openNow: p.openNow ?? null,
      why: explain(p, f.category),
    }));
  return c.json({ places, attribution: "Map data © OpenStreetMap contributors" });
});

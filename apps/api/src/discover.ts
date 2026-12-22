import { Hono } from "hono";
import { z } from "zod";
import { explain, openAt, rank, WEIGHTS, type Candidate, type Category } from "@trailmate/shared";
import { pool } from "./db";
import { perIp, Problem, type Env } from "./http";

const flag = z.literal("1").optional();

const Query = z.strictObject({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().int().min(200).max(50_000).default(10_000),
  category: z.enum(Object.keys(WEIGHTS) as [Category, ...Category[]]),
  q: z.string().trim().max(60).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(500).default(0),
  open_now: flag,
  open_24h: flag,
  veg: flag,
});

type Row = { id: string; name: string; lat: number; lng: number; distance: number; tags: Record<string, string>; reviews: number; stars: number };

/** A few reviews are pulled toward 3.5, which is also where an unreviewed place stands: good ones rise, poor ones sink. */
const standing = (r: { reviews: number; stars: number }) => (r.stars + 3 * 3.5) / (r.reviews + 3);

// OpenStreetMap text is written by the public: only pass on what looks like the thing it claims to be.
const phone = (t: Record<string, string>) => [t.phone, t["contact:phone"]].map((p) => p?.split(";")[0]!.trim()).find((p) => p && /^\+?[\d ()-]{6,20}$/.test(p) && p.replace(/\D/g, "").length >= 6) ?? null;
const vegetarian = (t: Record<string, string>) => ["yes", "only"].includes(t["diet:vegetarian"] ?? "") || (t.cuisine ?? "").toLowerCase().split(";").some((v) => v.trim() === "vegetarian");

export const discover = new Hono<Env>().get("/discover", perIp("discover", 60), async (c) => {
  const parsed = Query.safeParse(c.req.query());
  if (!parsed.success) throw new Problem(400, "Check the search values");
  const f = parsed.data;
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  // shortcut: ranks the 500 nearest matches; dense areas beyond that need ranking in SQL.
  // Filters run in the query so that the 500 are all candidates.
  const found = await pool.query<Row>(
    `SELECT id, name, tags, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng,
            ST_Distance(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) AS distance,
            COALESCE(r.reviews, 0)::int AS reviews, COALESCE(r.stars, 0)::int AS stars
       FROM places
       LEFT JOIN (SELECT place_id, count(*) AS reviews, sum(rating) AS stars FROM reviews GROUP BY place_id) r ON r.place_id = places.id
      WHERE category = $3 AND name IS NOT NULL
        AND ST_DWithin(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $4)
        AND ($5::text IS NULL OR name ILIKE $5)
        AND (NOT $6::boolean OR tags ? 'opening_hours')
        AND (NOT $7::boolean OR tags->>'opening_hours' = '24/7')
        AND (NOT $8::boolean OR tags->>'diet:vegetarian' IN ('yes', 'only') OR 'vegetarian' = ANY (string_to_array(replace(lower(tags->>'cuisine'), ' ', ''), ';')))
      ORDER BY (r.reviews IS NULL), distance, id LIMIT $9`,
    [f.lng, f.lat, f.category, f.radius, like, Boolean(f.open_now), Boolean(f.open_24h), Boolean(f.veg),
      // "open now" is decided in code, so read every candidate with hours before cutting to 500
      f.open_now ? 20_000 : 500],
  );
  const now = new Date();
  const items: (Candidate & Row)[] = found.rows
    .map((r) => ({ ...r, distanceM: r.distance, openNow: openAt(r.tags.opening_hours, now) }))
    .filter((r) => !f.open_now || r.openNow === true)
    .slice(0, 500);
  // reviewed places are ordered by their standing; everything else keeps the ranking by distance and opening
  const places = rank(items, f.category)
    .sort((a, b) => standing(b) - standing(a))
    .slice(f.offset, f.offset + f.limit)
    .map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      distanceM: Math.round(p.distanceM!),
      openNow: p.openNow ?? null,
      hours: p.tags.opening_hours?.slice(0, 100) ?? null,
      phone: phone(p.tags),
      vegetarian: vegetarian(p.tags),
      why: explain(p, f.category),
      rating: p.reviews ? Math.round((p.stars / p.reviews) * 10) / 10 : null,
      reviewCount: p.reviews,
    }));
  const next = f.offset + places.length;
  return c.json({ places, total: items.length, nextOffset: next < items.length ? next : null, attribution: "Map data © OpenStreetMap contributors" });
});

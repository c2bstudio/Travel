// Place details, and everything a signed-in person keeps about places: saved, reviews, preferences.
import { Hono } from "hono";
import { z } from "zod";
import { openAt } from "@trailmate/shared";
import { requireUser } from "./auth";
import { asUser, inTransaction, pool } from "./db";
import { body, limit, notFound, perIp, Problem, type Env } from "./http";

const uuid = (value: string | undefined) => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw notFound();
  return parsed.data;
};

// OpenStreetMap text is written by the public: every field is length-capped and links must be http(s).
const clip = (value: string | undefined, max = 200) => value?.trim().slice(0, max) || null;
export const webUrl = (value: string | undefined) => {
  try {
    const url = new URL(value?.includes("://") ? value : `https://${value}`);
    return value && /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.href.slice(0, 300) : null;
  } catch {
    return null;
  }
};
const dial = (value: string | undefined) => {
  const first = value?.split(";")[0]!.trim();
  return first && /^\+?[\d ()-]{6,20}$/.test(first) && first.replace(/\D/g, "").length >= 6 ? first : null;
};

type Row = { id: string; name: string | null; category: string; lat: number; lng: number; tags: Record<string, string> };

export const places = new Hono<Env>()
  // the map's own labels carry a name and a point: find the listing they refer to
  .get("/places/near", perIp("places", 120), async (c) => {
    const q = z.strictObject({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180), name: z.string().trim().min(1).max(120) })
      .safeParse(c.req.query());
    if (!q.success) throw new Problem(400, "Check the search values");
    const found = await pool.query<{ id: string }>(
      `SELECT id FROM places
        WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, 200) AND name IS NOT NULL AND lower(name) = lower($3)
        ORDER BY ST_Distance(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) LIMIT 1`,
      [q.data.lng, q.data.lat, q.data.name],
    );
    return c.json({ id: found.rows[0]?.id ?? null });
  })
  .get("/places/:id", perIp("places", 120), async (c) => {
    const id = uuid(c.req.param("id"));
    const found = await pool.query<Row>(
      "SELECT id, name, category, tags, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng FROM places WHERE id = $1", [id]);
    const p = found.rows[0];
    if (!p) throw notFound();
    const t = p.tags;
    const given = await pool.query<{ rating: number; count: number }>("SELECT rating, count(*)::int AS count FROM visible_reviews WHERE place_id = $1 GROUP BY rating", [id]);
    const stars = [1, 2, 3, 4, 5].map((n) => given.rows.find((row) => row.rating === n)?.count ?? 0); // how many gave 1, 2 … 5
    const reviewCount = stars.reduce((sum, n) => sum + n, 0);
    // only a first name is shown beside a review
    const reviews = await pool.query(
      `SELECT r.id, split_part(u.name, ' ', 1) AS author, r.rating, r.body, r.created_at AS at
         FROM visible_reviews r JOIN users u ON u.id = r.user_id WHERE r.place_id = $1 ORDER BY r.created_at DESC LIMIT 20`, [id]);
    return c.json({
      id: p.id,
      name: p.name ?? "Unnamed place",
      category: p.category,
      lat: p.lat,
      lng: p.lng,
      openNow: openAt(t.opening_hours, new Date()) ?? null,
      hours: clip(t.opening_hours, 100),
      phone: dial(t.phone) ?? dial(t["contact:phone"]),
      website: webUrl(t.website ?? t["contact:website"]),
      address: clip([t["addr:housenumber"], t["addr:street"], t["addr:city"], t["addr:postcode"]].filter(Boolean).join(", ")),
      description: clip(t["description:en"] ?? t.description, 500),
      details: Object.entries({
        Cuisine: clip(t.cuisine?.replaceAll(";", ", ").replaceAll("_", " ")),
        "Vegetarian food": clip(t["diet:vegetarian"], 10),
        "Wheelchair access": clip(t.wheelchair, 10),
        "Internet access": clip(t.internet_access, 10),
        "Air conditioning": clip(t.air_conditioning, 10),
        "Outdoor seating": clip(t.outdoor_seating, 10),
        Rooms: clip(t.rooms, 6),
        Operator: clip(t.operator ?? t.brand, 80),
      }).filter((entry): entry is [string, string] => entry[1] !== null),
      rating: reviewCount ? Math.round((stars.reduce((sum, n, i) => sum + n * (i + 1), 0) / reviewCount) * 10) / 10 : null,
      reviewCount,
      stars,
      reviews: reviews.rows,
    });
  });

const Preferences = z.strictObject({
  traveller: z.enum(["solo", "couple", "family", "friends", "work"]),
  interests: z.array(z.enum(["attraction", "restaurant", "stay", "viewpoint"])).max(4),
  budget: z.enum(["low", "medium", "high"]),
  transport: z.enum(["walk", "bike", "car", "public"]),
});
const Review = z.strictObject({ rating: z.number().int().min(1).max(5), body: z.string().trim().max(2000).default("") });

export const me = new Hono<Env>()
  .use(requireUser)
  .get("/preferences", async (c) => {
    const row = await asUser(c.get("userId"), async (db) => (await db.query("SELECT traveller, interests, budget, transport FROM user_preferences WHERE user_id = $1", [c.get("userId")])).rows[0]);
    return c.json({ preferences: row ?? null });
  })
  .put("/preferences", async (c) => {
    const p = await body(c, Preferences);
    await asUser(c.get("userId"), (db) =>
      db.query(
        `INSERT INTO user_preferences (user_id, traveller, interests, budget, transport) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET traveller = $2, interests = $3, budget = $4, transport = $5, updated_at = now()`,
        [c.get("userId"), p.traveller, [...new Set(p.interests)], p.budget, p.transport],
      ));
    return c.body(null, 204);
  })
  .get("/summary", async (c) => {
    const userId = c.get("userId");
    const out = await asUser(userId, async (db) => ({
      trips: (await db.query(
        `SELECT t.id, t.name,
                (SELECT count(*)::int FROM trip_members WHERE trip_id = t.id) AS people,
                (SELECT count(*)::int FROM trip_items WHERE trip_id = t.id) AS stops,
                COALESCE((SELECT b.net_base_minor FROM member_balances b JOIN trip_members m ON m.id = b.member_id
                           WHERE b.trip_id = t.id AND m.user_id = $1), 0)::text AS balance
           FROM trips t ORDER BY t.created_at DESC LIMIT 50`, [userId])).rows,
      saved: (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM saved_places WHERE user_id = $1", [userId])).rows[0]!.n,
    }));
    return c.json({ saved: out.saved, trips: out.trips.map((t) => ({ ...t, balance: Number(t.balance) })) });
  })
  .get("/saved", async (c) => {
    const rows = await asUser(c.get("userId"), async (db) =>
      (await db.query(
        `SELECT p.id, COALESCE(p.name, 'Unnamed place') AS name, p.category FROM saved_places s JOIN places p ON p.id = s.place_id
          WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 200`, [c.get("userId")])).rows);
    return c.json({ places: rows });
  })
  /** What this person has done with one place. */
  .get("/places/:id", async (c) => {
    const id = uuid(c.req.param("id"));
    const row = await asUser(c.get("userId"), async (db) =>
      (await db.query(
        `SELECT EXISTS (SELECT 1 FROM saved_places WHERE user_id = $1 AND place_id = $2) AS saved,
                (SELECT jsonb_build_object('id', id, 'rating', rating, 'body', COALESCE(body, '')) FROM reviews WHERE user_id = $1 AND place_id = $2) AS review,
                -- the trips of theirs that have this place in the plan
                (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'items', x.items, 'days', x.days) ORDER BY t.created_at DESC), '[]'::jsonb)
                   FROM (SELECT trip_id, jsonb_agg(id) AS items, jsonb_agg(day_index) AS days FROM trip_items WHERE place_id = $2 GROUP BY trip_id) x
                   JOIN trips t ON t.id = x.trip_id
                  WHERE EXISTS (SELECT 1 FROM trip_members m WHERE m.trip_id = t.id AND m.user_id = $1)) AS trips`,
        [c.get("userId"), id])).rows[0]);
    return c.json(row);
  })
  .put("/saved/:id", async (c) => {
    const id = uuid(c.req.param("id"));
    const userId = c.get("userId");
    limit(`save:${userId}`, 60);
    // service connection here and below: a deleted row is unreadable to the user's role, yet saving again revives it
    await inTransaction(async (db) => {
      // one save at a time for each person, or two at once both pass the limit
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended('saved:' || $1, 0))", [userId]);
      const count = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM saved_places WHERE user_id = $1 AND deleted_at IS NULL", [userId]);
      if (count.rows[0]!.n >= 200) throw new Problem(409, "You can save up to 200 places");
      await db.query(`INSERT INTO saved_places (user_id, place_id) VALUES ($1, $2)
        ON CONFLICT (user_id, place_id) DO UPDATE SET deleted_at = NULL, created_at = now() WHERE saved_places.deleted_at IS NOT NULL`, [userId, id]);
    });
    return c.body(null, 204);
  })
  .delete("/saved/:id", async (c) => {
    const id = uuid(c.req.param("id"));
    await pool.query("UPDATE saved_places SET deleted_at = now() WHERE user_id = $1 AND place_id = $2 AND deleted_at IS NULL", [c.get("userId"), id]);
    return c.body(null, 204);
  })
  .put("/places/:id/review", async (c) => {
    const id = uuid(c.req.param("id"));
    const userId = c.get("userId");
    limit(`review:${userId}`, 10);
    const input = await body(c, Review);
    // a review written again after deleting is new in date; reports against it still count
    await pool.query(
      `INSERT INTO reviews (place_id, user_id, rating, body) VALUES ($1, $2, $3, NULLIF($4, ''))
       ON CONFLICT (place_id, user_id) DO UPDATE SET rating = $3, body = NULLIF($4, ''), deleted_at = NULL,
         created_at = CASE WHEN reviews.deleted_at IS NULL THEN reviews.created_at ELSE now() END`,
      [id, userId, input.rating, input.body],
    );
    return c.body(null, 204);
  })
  .post("/reviews/:id/report", async (c) => {
    const id = uuid(c.req.param("id"));
    const userId = c.get("userId");
    limit(`report:${userId}`, 10, 60 * 60_000);
    const { reason } = await body(c, z.strictObject({ reason: z.enum(["spam", "abuse", "false", "personal"]) }));
    const found = await pool.query("SELECT 1 FROM reviews WHERE id = $1 AND user_id <> $2 AND deleted_at IS NULL", [id, userId]);
    if (!found.rowCount) throw notFound();
    await asUser(userId, (db) => db.query("INSERT INTO review_reports (review_id, user_id, reason) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [id, userId, reason]));
    return c.body(null, 204);
  })
  .delete("/places/:id/review", async (c) => {
    const id = uuid(c.req.param("id"));
    await pool.query("UPDATE reviews SET deleted_at = now() WHERE user_id = $1 AND place_id = $2 AND deleted_at IS NULL", [c.get("userId"), id]);
    return c.body(null, 204);
  });

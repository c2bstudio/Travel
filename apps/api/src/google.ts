// Google's rating, reviews and hours for one place, asked for when someone opens it.
// Their terms: nothing but the place id is stored, and it is never shown beside a map that is not Google's.
import { Hono } from "hono";
import { z } from "zod";
import { requireUser } from "./auth";
import { pool } from "./db";
import { limit, notFound, perIp, type Env } from "./http";

/** 220 a day is under 7,000 a month, the free allowance on an Indian billing account. */
export const DAILY_CALLS = 220;
const PER_PERSON_DAILY = 40;

const Found = z.object({ places: z.array(z.object({ id: z.string().regex(/^[\w-]{10,300}$/) })).optional() });
const link = z.string().regex(/^https:\/\/([\w-]+\.)*(google\.com|goo\.gl)\//).optional().catch(undefined);
const Details = z.object({
  displayName: z.object({ text: z.string() }).optional(),
  rating: z.number().min(0).max(5).optional(),
  userRatingCount: z.number().int().optional(),
  googleMapsUri: link,
  currentOpeningHours: z.object({ openNow: z.boolean().optional(), weekdayDescriptions: z.array(z.string()).optional() }).optional(),
  regularOpeningHours: z.object({ weekdayDescriptions: z.array(z.string()).optional() }).optional(),
  reviews: z.array(z.object({
    rating: z.number().optional(),
    text: z.object({ text: z.string() }).optional(),
    relativePublishTimeDescription: z.string().optional(),
    authorAttribution: z.object({ displayName: z.string(), uri: link }).optional(),
  })).optional(),
});

async function google(url: string, key: string, fields: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`https://places.googleapis.com/v1/${url}`, {
    method: body ? "POST" : "GET",
    headers: { "x-goog-api-key": key, "x-goog-fieldmask": fields, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw Object.assign(new Error(`Google Places returned ${res.status}`), { status: res.status });
  return res.json();
}

/** The id search is free. The box keeps a namesake in another town from being picked. */
async function placeId(key: string, name: string, lat: number, lng: number): Promise<string | null> {
  const d = 0.002; // about 200 m
  const found = Found.parse(await google("places:searchText", key, "places.id", {
    textQuery: name, pageSize: 1,
    locationRestriction: { rectangle: { low: { latitude: lat - d, longitude: lng - d }, high: { latitude: lat + d, longitude: lng + d } } },
  }));
  return found.places?.[0]?.id ?? null;
}

/** Counts one paid call, or says no when today's allowance is used. */
async function spend(): Promise<boolean> {
  const counted = await pool.query(
    `INSERT INTO google_usage (day, calls) VALUES (current_date, 1)
     ON CONFLICT (day) DO UPDATE SET calls = google_usage.calls + 1 WHERE google_usage.calls < $1`, [DAILY_CALLS]);
  return counted.rowCount === 1;
}

export const googlePlaces = new Hono<Env>().get("/places/:id/google", perIp("google", 30), requireUser, async (c) => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success) throw notFound();
  c.header("cache-control", "no-store");
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) return c.json({ status: "off" });
  const found = await pool.query<{ name: string | null; lat: number; lng: number; google_place_id: string | null; fresh: boolean | null }>(
    `SELECT name, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng, google_place_id,
            google_checked_at > now() - interval '30 days' AS fresh FROM places WHERE id = $1`, [id.data]);
  const p = found.rows[0];
  if (!p) throw notFound();
  limit(`google-day:${c.get("userId")}`, PER_PERSON_DAILY, 86_400_000);
  try {
    let gid = p.google_place_id;
    if (!p.fresh) {
      gid = p.name ? await placeId(key, p.name, p.lat, p.lng) : null;
      await pool.query("UPDATE places SET google_place_id = $2, google_checked_at = now() WHERE id = $1", [id.data, gid]);
    }
    if (!gid) return c.json({ status: "none" });
    if (!(await spend())) return c.json({ status: "limit" });
    const d = Details.parse(await google(`places/${encodeURIComponent(gid)}?languageCode=en`, key,
      "displayName,rating,userRatingCount,googleMapsUri,currentOpeningHours,regularOpeningHours,reviews"));
    return c.json({
      status: "ok",
      name: d.displayName?.text ?? null, // shown, so a wrong match can be noticed
      rating: d.rating ?? null,
      ratingCount: d.userRatingCount ?? 0,
      openNow: d.currentOpeningHours?.openNow ?? null,
      hours: (d.currentOpeningHours?.weekdayDescriptions ?? d.regularOpeningHours?.weekdayDescriptions ?? []).slice(0, 7),
      url: d.googleMapsUri ?? null,
      reviews: (d.reviews ?? []).slice(0, 5).map((r) => ({
        author: r.authorAttribution?.displayName ?? "A Google user",
        authorUrl: r.authorAttribution?.uri ?? null,
        rating: r.rating ?? null,
        when: r.relativePublishTimeDescription ?? "",
        text: r.text?.text.slice(0, 2000) ?? "",
      })),
    });
  } catch (e) {
    // an id Google no longer knows is looked up again next time
    if ((e as { status?: number }).status === 404) await pool.query("UPDATE places SET google_checked_at = NULL WHERE id = $1", [id.data]);
    console.error(JSON.stringify({ requestId: c.get("requestId"), error: (e as Error).message }));
    return c.json({ status: "unavailable" });
  }
});

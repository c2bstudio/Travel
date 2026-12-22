// Real photos for places, from Wikimedia Commons: free to show when the author and licence are credited.
import { Hono } from "hono";
import { z } from "zod";
import { pool } from "./db";
import { notFound, perIp, type Env } from "./http";

type Photo = { src: string; page: string; credit: string; license: string; nearby: boolean };

const Answer = z.object({
  query: z.object({
    pages: z.record(z.string(), z.object({
      index: z.number().optional(),
      imageinfo: z.array(z.object({
        mime: z.string(),
        thumburl: z.string().regex(/^https:\/\/(upload|thumb)\.wikimedia\.org\//).optional(),
        descriptionurl: z.string().startsWith("https://commons.wikimedia.org/"),
        extmetadata: z.object({ Artist: z.object({ value: z.string() }).optional(), LicenseShortName: z.object({ value: z.string() }).optional() }).optional(),
      })).optional(),
    })),
  }).optional(),
});
const Entity = z.object({ claims: z.object({ P18: z.array(z.object({ mainsnak: z.object({ datavalue: z.object({ value: z.string() }) }) })).optional() }) });

// The hosts are fixed; only a title, an item number or a place's public position is sent.
async function ask(host: "commons.wikimedia.org" | "www.wikidata.org" | "en.wikipedia.org", params: Record<string, string>): Promise<unknown> {
  const res = await fetch(`https://${host}/w/api.php?${new URLSearchParams({ format: "json", ...params })}`, {
    headers: { "user-agent": "Trailmate/0.1 (local development)" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`photo service returned ${res.status}`);
  const json = (await res.json()) as { error?: unknown };
  if (json.error) throw new Error("photo service is busy");
  return json;
}

async function commons(params: Record<string, string>, nearby: boolean, pick = 0): Promise<Photo | null> {
  const found = Answer.parse(await ask("commons.wikimedia.org", {
    action: "query", prop: "imageinfo", iiprop: "url|mime|extmetadata", iiurlwidth: "500", iiextmetadatafilter: "Artist|LicenseShortName", ...params,
  }));
  const pages = Object.values(found.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  // photographs only: maps, logos and drawings are usually other file types
  const usable = pages.map((p) => p.imageinfo?.[0]).filter((i) => i?.mime === "image/jpeg" && i.thumburl);
  const info = usable[pick % (usable.length || 1)];
  if (!info) return null;
  const text = (value: string | undefined) => value?.replace(/<[^>]*>/g, "").trim().slice(0, 80);
  return {
    src: info.thumburl!,
    page: info.descriptionurl,
    credit: text(info.extmetadata?.Artist?.value) || "Wikimedia Commons",
    license: text(info.extmetadata?.LicenseShortName?.value) || "see licence",
    nearby,
  };
}

const Articles = z.object({ query: z.object({ pages: z.record(z.string(), z.object({ pageimage: z.string().optional() })) }).optional() });

/** Pictures of the sights Wikipedia knows within a kilometre: fewer than Commons has, but its search is rarely overloaded. */
async function fromArticles(lat: number, lng: number, pick: number): Promise<Photo | null> {
  const found = Articles.parse(await ask("en.wikipedia.org", {
    action: "query", generator: "geosearch", ggscoord: `${lat}|${lng}`, ggsradius: "1000", ggslimit: "10", prop: "pageimages", piprop: "name",
  }));
  const titles = Object.values(found.query?.pages ?? {}).flatMap((p) => (p.pageimage && /\.jpe?g$/i.test(p.pageimage) ? [`File:${p.pageimage}`] : []));
  return titles.length ? commons({ titles: titles.join("|") }, true, pick) : null;
}

/** The place's own picture when the map data links one, otherwise a photo taken close by (and labelled so). */
/**
 * `pick` differs from place to place, so neighbours do not all show the same nearby photo.
 * Each source may fail on its own; when none gives a photo and one failed, this throws so nothing is cached.
 */
async function find(tags: Record<string, string>, lat: number, lng: number, pick: number): Promise<Photo | null> {
  let failed = false;
  const attempt = async <T>(work: () => Promise<T>) => work().catch(() => { failed = true; return null; });

  let file = /^File:[^|]{1,200}$/.test(tags.wikimedia_commons ?? "") ? tags.wikimedia_commons! : null;
  if (!file && /^Q\d{1,12}$/.test(tags.wikidata ?? "")) {
    file = await attempt(async () => {
      const data = (await ask("www.wikidata.org", { action: "wbgetentities", ids: tags.wikidata!, props: "claims" })) as { entities?: Record<string, unknown> };
      const picture = Entity.safeParse(data.entities?.[tags.wikidata!]).data?.claims.P18?.[0]?.mainsnak.datavalue.value;
      return picture ? `File:${picture}` : null;
    });
  }
  const photo =
    (file ? await attempt(() => commons({ titles: file }, false)) : null) ??
    (await attempt(() => commons({ generator: "geosearch", ggscoord: `${lat}|${lng}`, ggsradius: "500", ggsnamespace: "6", ggslimit: "10" }, true, pick))) ??
    (await attempt(() => fromArticles(lat, lng, pick)));
  if (!photo && failed) throw new Error("photo sources unavailable");
  return photo;
}

// shortcut: kept in this process and two lookups at a time. Store the answers in the database before real traffic.
const cache = new Map<string, Photo | null>();
const lanes: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()];
let turn = 0;
function queued<T>(work: () => Promise<T>): Promise<T> {
  const lane = turn++ % lanes.length;
  const run = lanes[lane]!.then(work, work);
  lanes[lane] = run.catch(() => null);
  return run;
}

export const photos = new Hono<Env>().get("/places/:id/photo", perIp("photo", 240), async (c) => {
  const id = z.uuid().safeParse(c.req.param("id"));
  if (!id.success) throw notFound();
  const hit = cache.get(id.data);
  if (hit !== undefined) return c.json({ photo: hit });
  const found = await pool.query<{ tags: Record<string, string>; lat: number; lng: number }>(
    "SELECT tags, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lng FROM places WHERE id = $1", [id.data]);
  const p = found.rows[0];
  if (!p) throw notFound();
  try {
    const photo = await queued(() => find(p.tags, p.lat, p.lng, Number.parseInt(id.data.slice(0, 4), 16)));
    if (cache.size >= 2000) cache.delete(cache.keys().next().value!);
    cache.set(id.data, photo);
    return c.json({ photo });
  } catch {
    return c.json({ photo: null, unavailable: true }); // not cached: ask again next time
  }
});

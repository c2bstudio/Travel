// Loads places for one region from OpenStreetMap (Overpass). Data is ODbL: show attribution.
// Usage: npm run import:osm            (Goa)
//        npm run import:osm -- 12.8,77.4,13.1,77.8   (south,west,north,east)
import { pool } from "./db";

const bbox = (process.argv[2] ?? "14.89,73.67,15.80,74.34").split(",").map(Number);
const [s = NaN, w = NaN, n = NaN, e = NaN] = bbox;
if (bbox.length !== 4 || !bbox.every(Number.isFinite) || !(s < n && w < e) || n - s > 2 || e - w > 2) {
  throw new Error("give south,west,north,east, at most 2 degrees each way");
}

type Element = { type: "node" | "way" | "relation"; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };

function category(t: Record<string, string>): string | undefined {
  const a = t.amenity, o = t.tourism;
  if (a === "fuel") return "petrol";
  if (a === "charging_station") return "ev_charging";
  if (a === "hospital" || t.healthcare === "hospital") return "hospital";
  if (a === "pharmacy") return "pharmacy";
  if (a === "atm") return "atm";
  if (a === "restaurant" || a === "cafe") return "restaurant";
  if (o === "chalet") return "cottage";
  if (o === "hotel" || o === "guest_house" || o === "hostel" || o === "apartment") return "stay";
  if (o === "viewpoint") return "viewpoint";
  if (o === "attraction" || t.historic || t.natural === "waterfall" || t.natural === "beach") return "attraction";
  return undefined;
}

const box = `(${s},${w},${n},${e})`;
const query = `[out:json][timeout:120];(
  nwr["amenity"~"^(fuel|charging_station|hospital|pharmacy|atm|restaurant|cafe)$"]${box};
  nwr["healthcare"="hospital"]${box};
  nwr["tourism"~"^(chalet|hotel|guest_house|hostel|apartment|viewpoint|attraction)$"]${box};
  nwr["historic"]["name"]${box};
  nwr["natural"~"^(waterfall|beach)$"]["name"]${box};
);out center tags;`;

// Public mirrors, tried in order. Only the region and tag filters are sent.
const SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function fetchElements(url: string): Promise<Element[]> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "trailmate-demo/0.1" },
    body: new URLSearchParams({ data: query }),
    signal: AbortSignal.timeout(150_000),
  });
  if (!res.ok) throw new Error(`returned ${res.status}`);
  const { elements, remark } = (await res.json()) as { elements?: Element[]; remark?: string };
  if (remark?.includes("error") || !Array.isArray(elements)) throw new Error(`could not finish: ${remark ?? "bad response"}`);
  return elements;
}

let elements: Element[] | undefined;
for (const url of SERVERS) {
  try {
    elements = await fetchElements(url);
    break;
  } catch (error) {
    console.warn(`${new URL(url).host} ${(error as Error).message}; trying the next server`);
  }
}
if (!elements) throw new Error("no map server answered; try again later");

const rows = elements.flatMap((el) => {
  const tags = el.tags ?? {};
  const cat = category(tags);
  const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  if (!cat || lat === undefined || lon === undefined) return [];
  return [{ osm_id: el.id, osm_type: el.type[0], category: cat, name: (tags["name:en"] ?? tags.name ?? null)?.slice(0, 200) ?? null, lat, lon, tags }];
});

for (let i = 0; i < rows.length; i += 500) {
  await pool.query(
    `INSERT INTO places (osm_id, osm_type, category, name, geom, tags)
     SELECT osm_id, osm_type, category::place_category, name, ST_SetSRID(ST_MakePoint(lon, lat), 4326)::geography, tags
       FROM jsonb_to_recordset($1::jsonb) AS x(osm_id bigint, osm_type text, category text, name text, lat float8, lon float8, tags jsonb)
     ON CONFLICT (osm_type, osm_id) DO UPDATE
       SET category = excluded.category, name = excluded.name, geom = excluded.geom, tags = excluded.tags, updated_at = now()`,
    [JSON.stringify(rows.slice(i, i + 500))],
  );
}
console.log(`imported ${rows.length} places`);
await pool.end();

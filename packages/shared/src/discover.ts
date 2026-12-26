/** The place filters a traveller can set, and the query they become. */
export type Filters = {
  radius: number;
  sort: "recommended" | "nearest" | "rating";
  open_now: boolean;
  reviewed: boolean;
  veg: boolean;
  wheelchair: boolean;
  phone: boolean;
};

export const NO_FILTERS: Filters = { radius: 20_000, sort: "recommended", open_now: false, reviewed: false, veg: false, wheelchair: false, phone: false };

/** About 110 m: near enough to rank by distance, without telling the server which building someone is in. */
export const coarse = (degrees: number) => String(Math.round(degrees * 1000) / 1000);

export function discoverQuery(centre: { lat: number; lng: number }, category: string, filters: Filters, offset = 0, limit = 20): string {
  const { radius, sort, ...flags } = filters;
  const query = [
    ["lat", coarse(centre.lat)], ["lng", coarse(centre.lng)], ["category", category],
    ["radius", String(radius)], ["sort", sort], ["offset", String(offset)], ["limit", String(limit)],
    ...Object.entries(flags).filter(([, on]) => on).map(([name]) => [name, "1"]),
  ];
  return `/discover?${query.map(([name, value]) => `${name}=${encodeURIComponent(value!)}`).join("&")}`;
}

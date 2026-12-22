export type Category =
  | "attraction" | "restaurant" | "stay" | "cottage" | "petrol" | "ev_charging"
  | "hospital" | "pharmacy" | "atm" | "viewpoint" | "other";

export type Candidate = {
  id: string;
  rating?: number; // 1..5, absent when unknown (offline or no data)
  reviewCount?: number;
  recency?: number; // 0..1, share of reviews from the last year
  spread?: number; // 0..1, 1 = reviews spread over time, 0 = suspicious burst
  photos?: number; // 0..1, normalised photo count
  distanceM?: number;
  openNow?: boolean; // undefined = unknown
  firstParty?: number; // 0..1, our own users' signal
};

type Terms = "bayes" | "recency" | "spread" | "photos" | "distance" | "open" | "firstParty";
type Weights = Record<Terms, number>;

const PRIOR = 60; // m: how many reviews a place needs before its own rating outweighs the category mean

const GENERAL: Weights = { bayes: 0.45, recency: 0.15, spread: 0.1, photos: 0.1, distance: 0.1, open: 0.05, firstParty: 0.05 };
const STAY: Weights = { bayes: 0.45, recency: 0.1, spread: 0.2, photos: 0.1, distance: 0.05, open: 0, firstParty: 0.1 };
const FUEL: Weights = { bayes: 0.1, recency: 0, spread: 0, photos: 0, distance: 0.5, open: 0.35, firstParty: 0.05 };
const MEDICAL: Weights = { bayes: 0.05, recency: 0, spread: 0, photos: 0, distance: 0.5, open: 0.4, firstParty: 0.05 };

export const WEIGHTS: Record<Category, Weights> = {
  attraction: GENERAL, restaurant: GENERAL, viewpoint: GENERAL, other: GENERAL,
  stay: STAY, cottage: STAY,
  petrol: FUEL, ev_charging: FUEL, atm: FUEL,
  hospital: MEDICAL, pharmacy: MEDICAL,
};

// Distance at which the distance term falls to ~37%. People travel far for sights, not for fuel.
const DECAY_M: Record<Category, number> = {
  attraction: 25000, restaurant: 5000, viewpoint: 25000, other: 10000, stay: 15000, cottage: 25000,
  petrol: 5000, ev_charging: 10000, atm: 3000, hospital: 10000, pharmacy: 3000,
};

/** Bayesian average: a place with few reviews is pulled toward the category mean. */
export function bayes(rating: number, reviews: number, categoryMean: number, m = PRIOR): number {
  return (reviews / (reviews + m)) * rating + (m / (reviews + m)) * categoryMean;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export function termValues(c: Candidate, cat: Category, categoryMean: number): Record<Terms, number> {
  const b = bayes(c.rating ?? categoryMean, c.reviewCount ?? 0, categoryMean);
  return {
    bayes: clamp01((b - 1) / 4),
    recency: clamp01(c.recency ?? 0.5),
    spread: clamp01(c.spread ?? 0.5),
    photos: clamp01(c.photos ?? 0),
    distance: c.distanceM === undefined ? 0.5 : Math.exp(-Math.max(0, c.distanceM) / DECAY_M[cat]),
    open: c.openNow === undefined ? 0.5 : c.openNow ? 1 : 0,
    firstParty: clamp01(c.firstParty ?? 0),
  };
}

export function score(c: Candidate, cat: Category, categoryMean = 4.0): number {
  const t = termValues(c, cat, categoryMean);
  const w = WEIGHTS[cat];
  return (Object.keys(w) as Terms[]).reduce((s, k) => s + w[k] * t[k], 0);
}

const PHRASE: Record<Terms, (c: Candidate) => string> = {
  bayes: (c) => `${c.rating} from ${c.reviewCount ?? 0} reviews`,
  recency: () => "recent reviews",
  spread: () => "steady reviews",
  photos: () => "lots of photos",
  distance: (c) => `${(c.distanceM! / 1000).toFixed(1)} km away`,
  open: (c) => (c.openNow ? "open now" : "closed now"),
  firstParty: () => "loved by Trailmate users",
};

/** One-line "why ranked": the two terms that contributed most. */
export function explain(c: Candidate, cat: Category, categoryMean = 4.0): string {
  const t = termValues(c, cat, categoryMean);
  const w = WEIGHTS[cat];
  // never state something we do not know: a term with no data gives no reason
  const known: Record<Terms, boolean> = {
    bayes: c.rating !== undefined,
    recency: (c.recency ?? 0) > 0,
    spread: (c.spread ?? 0) > 0,
    photos: (c.photos ?? 0) > 0,
    distance: c.distanceM !== undefined,
    open: c.openNow !== undefined,
    firstParty: (c.firstParty ?? 0) > 0,
  };
  return (Object.keys(w) as Terms[])
    .filter((k) => w[k] > 0 && known[k])
    .sort((a, b) => w[b] * t[b] - w[a] * t[a] || (a < b ? -1 : 1))
    .slice(0, 2)
    .map((k) => PHRASE[k](c))
    .join(" · ");
}

export function rank<T extends Candidate>(items: T[], cat: Category, categoryMean = 4.0): T[] {
  const s = new Map(items.map((i) => [i.id, score(i, cat, categoryMean)]));
  return [...items].sort((a, b) => s.get(b.id)! - s.get(a.id)! || (a.id < b.id ? -1 : 1));
}

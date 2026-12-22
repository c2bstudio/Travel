import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { type Candidate, type Category, WEIGHTS, bayes, explain, rank, score } from "./ranking";

const CATS = Object.keys(WEIGHTS) as Category[];

describe("bayes", () => {
  it("pulls a thin rating toward the category mean", () => {
    expect(bayes(5, 0, 4)).toBe(4);
    expect(bayes(4.9, 12, 4.0)).toBeLessThan(bayes(4.6, 3000, 4.0));
  });
});

describe("weights", () => {
  it("add up to 1 for every category", () => {
    for (const c of CATS) expect(Object.values(WEIGHTS[c]).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});

describe("rank", () => {
  it("puts 4.6 from 3000 reviews above 4.9 from 12", () => {
    const a: Candidate = { id: "thin", rating: 4.9, reviewCount: 12 };
    const b: Candidate = { id: "proven", rating: 4.6, reviewCount: 3000 };
    expect(rank([a, b], "attraction").map((x) => x.id)).toEqual(["proven", "thin"]);
  });

  it("for a hospital, a near open one beats a better-rated far closed one", () => {
    const near: Candidate = { id: "near", rating: 3.9, reviewCount: 200, distanceM: 800, openNow: true };
    const far: Candidate = { id: "far", rating: 4.9, reviewCount: 5000, distanceM: 20000, openNow: false };
    expect(rank([far, near], "hospital")[0]!.id).toBe("near");
  });

  it("breaks ties by id", () => {
    expect(rank([{ id: "b" }, { id: "a" }], "other").map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("scores stay in [0,1] for any input, including missing data", () => {
    const cand = fc.record(
      {
        id: fc.constant("x"),
        rating: fc.double({ min: 1, max: 5, noNaN: true }),
        reviewCount: fc.nat(100000),
        recency: fc.double({ min: -1, max: 2, noNaN: true }),
        spread: fc.double({ min: 0, max: 1, noNaN: true }),
        photos: fc.double({ min: 0, max: 1, noNaN: true }),
        distanceM: fc.double({ min: -10, max: 1e6, noNaN: true }),
        openNow: fc.boolean(),
        firstParty: fc.double({ min: 0, max: 1, noNaN: true }),
      },
      { requiredKeys: ["id"] },
    );
    fc.assert(
      fc.property(cand, fc.constantFrom(...CATS), (c, cat) => {
        const s = score(c, cat);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(1 + 1e-9);
      }),
    );
  });
});

describe("explain", () => {
  it("names the two strongest reasons", () => {
    expect(explain({ id: "h", openNow: true, distanceM: 500 }, "hospital")).toContain("open now");
    expect(explain({ id: "h", openNow: false, distanceM: 2000 }, "hospital")).toContain("2.0 km away");
    expect(explain({ id: "p", rating: 4.6, reviewCount: 3100, distanceM: 100000 }, "attraction")).toContain("4.6 from 3100 reviews");
  });

  it("covers the other reasons", () => {
    const base = { id: "s", rating: 1, reviewCount: 1000 };
    expect(explain({ ...base, spread: 1, photos: 1, firstParty: 1, recency: 0 }, "stay")).toBe("steady reviews · loved by Trailmate users");
    expect(explain({ ...base, spread: 1, photos: 1, firstParty: 0, recency: 0 }, "stay")).toBe("steady reviews · lots of photos");
    expect(explain({ ...base, recency: 1, spread: 0 }, "attraction")).toBe("recent reviews · 1 from 1000 reviews");
  });
});

describe("explain with missing data", () => {
  it("states only what is known", () => {
    expect(explain({ id: "h" }, "hospital")).toBe("");
    expect(explain({ id: "z", photos: 0, recency: 0, spread: 0 }, "attraction")).toBe("");
    expect(explain({ id: "h", distanceM: 1200 }, "hospital")).toBe("1.2 km away");
  });
});

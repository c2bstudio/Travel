import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { SplitError, splitExpense } from "./split";

const ids = fc.uniqueArray(fc.constantFrom("a", "b", "c", "d", "e", "f", "g", "h"), { minLength: 1, maxLength: 8 });
const total = fc.integer({ min: 1, max: 1_000_000_000 });
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

describe("splitExpense", () => {
  it("equal: shares add up and differ by at most one unit", () => {
    fc.assert(
      fc.property(ids, total, (members, t) => {
        const out = splitExpense(t, { mode: "equal", members }, members[0]!);
        expect(sum(out)).toBe(t);
        const v = Object.values(out);
        expect(Math.max(...v) - Math.min(...v)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 10_000 },
    );
  });

  it("shares: add up and stay within one unit of the exact proportion (leftovers go to the payer first, not by largest remainder)", () => {
    fc.assert(
      fc.property(fc.dictionary(fc.constantFrom("a", "b", "c", "d"), fc.integer({ min: 1, max: 20 }), { minKeys: 1 }), total, (w, t) => {
        const out = splitExpense(t, { mode: "shares", weights: w }, "a");
        expect(sum(out)).toBe(t);
        const W = Object.values(w).reduce((a, b) => a + b, 0);
        for (const [k, wk] of Object.entries(w)) expect(Math.abs(out[k]! - (t * wk) / W)).toBeLessThanOrEqual(1);
      }),
      { numRuns: 5_000 },
    );
  });

  it("percent: adds up for any split of 100%", () => {
    fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 9999 }), { minLength: 1, maxLength: 5 }), total, (cuts, t) => {
        const edges = [0, ...cuts.sort((x, y) => x - y), 10000];
        const bp = Object.fromEntries(edges.slice(1).map((e, i) => [`m${i}`, e - edges[i]!]));
        expect(sum(splitExpense(t, { mode: "percent", basisPoints: bp }, "m0"))).toBe(t);
      }),
      { numRuns: 5_000 },
    );
  });

  it("gives leftover units to the payer first, then the lowest id", () => {
    expect(splitExpense(100, { mode: "equal", members: ["a", "b", "c"] }, "b")).toEqual({ a: 33, b: 34, c: 33 });
    expect(splitExpense(100, { mode: "equal", members: ["a", "b", "c"] }, "z")).toEqual({ a: 34, b: 33, c: 33 });
    expect(splitExpense(101, { mode: "equal", members: ["c", "a", "b"] }, "z")).toEqual({ a: 34, b: 34, c: 33 });
  });

  it("does not depend on member order", () => {
    const m = ["a", "b", "c", "d"];
    expect(splitExpense(1003, { mode: "equal", members: m }, "c")).toEqual(
      splitExpense(1003, { mode: "equal", members: [...m].reverse() }, "c"),
    );
  });

  it("exact: accepts matching amounts, rejects the rest", () => {
    expect(splitExpense(100, { mode: "exact", amounts: { a: 70, b: 30 } }, "a")).toEqual({ a: 70, b: 30 });
    expect(() => splitExpense(100, { mode: "exact", amounts: { a: 70, b: 20 } }, "a")).toThrow(SplitError);
    expect(() => splitExpense(100, { mode: "exact", amounts: { a: 110, b: -10 } }, "a")).toThrow(SplitError);
    expect(() => splitExpense(100, { mode: "exact", amounts: { a: 99.5, b: 0.5 } }, "a")).toThrow();
  });

  it("rejects invalid input", () => {
    expect(() => splitExpense(0, { mode: "equal", members: ["a"] }, "a")).toThrow(SplitError);
    expect(() => splitExpense(1.5, { mode: "equal", members: ["a"] }, "a")).toThrow();
    expect(() => splitExpense(10, { mode: "equal", members: [] }, "a")).toThrow(SplitError);
    expect(() => splitExpense(10, { mode: "equal", members: ["a", "a"] }, "a")).toThrow(SplitError);
    expect(() => splitExpense(10, { mode: "shares", weights: { a: -1, b: 1 } }, "a")).toThrow(SplitError);
    expect(() => splitExpense(10, { mode: "shares", weights: { a: 1.5 } }, "a")).toThrow(SplitError);
    expect(() => splitExpense(10, { mode: "percent", basisPoints: { a: 5000, b: 4000 } }, "a")).toThrow(SplitError);
  });

  it("treats a __proto__ member id as plain data", () => {
    const out = splitExpense(100, { mode: "equal", members: ["__proto__", "a"] }, "a");
    expect(Object.keys(out).sort()).toEqual(["__proto__", "a"]);
    expect(out["__proto__"]! + out["a"]!).toBe(100);
  });
});

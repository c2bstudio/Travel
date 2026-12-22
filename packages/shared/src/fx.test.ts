import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { proportion, toBase } from "./fx";

describe("fx", () => {
  it("converts and rounds to the nearest paisa", () => {
    expect(toBase(1000, "83.25")).toBe(83250);
    expect(toBase(1, "0.5")).toBe(1);
    expect(toBase(333, "0.0123")).toBe(4);
    for (const bad of ["0", "-1", "1e3", "", "1,5", "1.123456789"]) expect(() => toBase(100, bad), bad).toThrow();
  });

  it("always divides the converted total exactly", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1_000_000_000 }), fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 1, maxLength: 12 }), (total, weights) => {
        fc.pre(weights.some((w) => w > 0));
        const shares = Object.fromEntries(weights.map((w, i) => [`m${i}`, w]));
        const parts = proportion(total, shares);
        expect(Object.values(parts).reduce((a, b) => a + b, 0)).toBe(total);
        for (const [k, w] of Object.entries(shares)) if (w === 0) expect(parts[k]).toBe(0);
      }),
    );
  });
});

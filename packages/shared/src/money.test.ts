import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { MoneyError, assertMinor, formatMinor, parseMajor } from "./money";

describe("parseMajor", () => {
  it("converts to minor units without floats", () => {
    expect(parseMajor("12.5", "INR")).toBe(1250);
    expect(parseMajor("0.05", "INR")).toBe(5);
    expect(parseMajor("1000", "INR")).toBe(100000);
    expect(parseMajor("500", "JPY")).toBe(500);
  });

  it("rejects bad input", () => {
    for (const bad of ["1.234", "abc", "-1", "", ".5", "1e3", "12345678901234"]) {
      expect(() => parseMajor(bad, "INR")).toThrow(MoneyError);
    }
    expect(() => parseMajor("1.5", "JPY")).toThrow(MoneyError);
  });

  it("round-trips any whole number of paise", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e12 }), (n) => {
        const text = `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
        expect(parseMajor(text, "INR")).toBe(n);
      }),
    );
  });
});

describe("assertMinor", () => {
  it("accepts safe integers only", () => {
    expect(() => assertMinor(5)).not.toThrow();
    for (const bad of [1.5, NaN, Infinity, 2 ** 53]) expect(() => assertMinor(bad)).toThrow(MoneyError);
  });
});

describe("formatMinor", () => {
  it("formats for display", () => {
    expect(formatMinor(123456, "INR")).toContain("1,234.56");
    expect(formatMinor(500, "JPY")).toContain("500");
  });
});

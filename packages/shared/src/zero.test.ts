import { describe, it, expect } from "vitest";
import { splitExpense } from "./split.js";
describe("zero weights", () => {
  it("percent allows a 0% member", () => {
    expect(splitExpense(100, { mode: "percent", basisPoints: { a: 10000, b: 0 } }, "a")).toEqual({ a: 100, b: 0 });
  });
  it("shares allows a 0-share member", () => {
    expect(splitExpense(100, { mode: "shares", weights: { a: 1, b: 0 } }, "a")).toEqual({ a: 100, b: 0 });
  });
  it("leftover never goes to a zero-weight payer", () => {
    expect(splitExpense(101, { mode: "shares", weights: { a: 0, b: 1, c: 1 } }, "a")).toEqual({ a: 0, b: 51, c: 50 });
  });
  it("rejects all-zero weights", () => {
    expect(() => splitExpense(100, { mode: "shares", weights: { a: 0 } }, "a")).toThrow();
  });
});

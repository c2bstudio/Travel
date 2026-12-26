import { describe, expect, it } from "vitest";
import { tally, addDays, billSplit, dateRange, dayCount, dayName, dayRoute, paymentSeed, upiLink, uuidFrom } from "./trip";

describe("trip helpers", () => {
  it("builds a UPI link with an exact amount", () => {
    expect(upiLink("asha@upi", "Asha R", 82005)).toBe("upi://pay?pa=asha%40upi&pn=Asha%20R&am=820.05&cu=INR&tn=Trailmate");
    expect(upiLink("asha@upi&am=1", "Asha", 100)).toBeNull();
    expect(upiLink("asha@upi", "Asha", 0)).toBeNull();
  });
  it("routes through the stops in order", () => {
    expect(dayRoute([])).toBeNull();
    expect(dayRoute([{ lat: 1, lng: 2 }])).toBe("https://www.google.com/maps/dir/?api=1&destination=1%2C2");
    expect(dayRoute([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }])).toBe("https://www.google.com/maps/dir/?api=1&destination=3%2C4&waypoints=1%2C2");
    const many = Array.from({ length: 14 }, (_, i) => ({ lat: i, lng: i }));
    expect(dayRoute(many)).toContain("destination=9%2C9");
  });
  it("counts days across a month end", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayCount("2026-12-30", "2027-01-01", [])).toBe(3);
    expect(dayCount(null, null, [])).toBe(1);
    expect(dayCount("2026-12-30", "2026-12-30", [3])).toBe(4);
  });
});

describe("bill screen", () => {
  const ids = ["a", "b", "c"];
  it("shares equally among those left in", () => {
    expect(billSplit("equal", 900, ids, {}, ["c"])).toEqual({ split: { mode: "equal", members: ["a", "b"] } });
    expect(billSplit("equal", 900, ids, {}, ids)).toEqual({ problem: "Pick at least one person" });
  });
  it("says how far typed amounts and percentages are from the total", () => {
    expect(billSplit("exact", 90000, ids, { a: "500" }, [])).toEqual({ problem: "₹400.00 still to share out" });
    expect(billSplit("exact", 90000, ids, { a: "500", b: "400" }, [])).toEqual({ split: { mode: "exact", amounts: { a: 50000, b: 40000 } } });
    expect(billSplit("percent", 90000, ids, { a: "60", b: "50" }, [])).toEqual({ problem: "10% more than the whole" });
    expect(billSplit("percent", 90000, ids, { a: "33.34", b: "33.33", c: "33.33" }, [])).toEqual({ split: { mode: "percent", basisPoints: { a: 3334, b: 3333, c: 3333 } } });
  });
  it("counts a blank share as one and refuses text", () => {
    expect(billSplit("shares", 900, ids, { a: "2", c: "0" }, [])).toEqual({ split: { mode: "shares", weights: { a: 2, b: 1 } } });
    expect(billSplit("shares", 900, ids, { a: "1.5" }, [])).toHaveProperty("problem");
    expect(billSplit("exact", 900, ids, { a: "abc" }, [])).toHaveProperty("problem");
  });
  it("names days and ranges", () => {
    expect(dayName("2026-12-25")).toBe("Fri 25");
    expect(dateRange("2027-01-12", "2027-01-14")).toBe("12 to 14 Jan");
    expect(dateRange("2026-12-30", "2027-01-01")).toBe("30 Dec to 1 Jan");
    expect(dateRange(null, null)).toBe("");
  });
});

describe("payment id", () => {
  const t = { from: "a", to: "b", amount: 100 };
  it("is the same for the same view and new once a payment is recorded", () => {
    expect(paymentSeed("x", t)).toBe(paymentSeed("x", { ...t }));
    expect(paymentSeed("x", t, "p1")).not.toBe(paymentSeed("x", t));
  });
  it("is laid out as a UUID", () => {
    expect(uuidFrom("0123456789abcdef".repeat(4))).toBe("01234567-89ab-4def-8123-456789abcdef");
  });
});

describe("tally", () => {
  const bill = (amount: number, paidBy: string, shares: Record<string, number>, voided = false) => ({ amount, paidBy, shares, voided });
  const bills = [
    bill(80000, "kavin", { me: 26667, kumar: 26666, kavin: 26667 }),
    bill(100000, "kumar", { me: 50000, kumar: 50000 }),
    bill(10000, "me", { me: 5000, kumar: 5000 }),
    bill(99900, "me", { kumar: 99900 }, true),
  ];
  it("adds up to the balances shown, leaving voided bills out", () => {
    expect(tally(["me", "kumar", "kavin"], bills, []).map((r) => r.net)).toEqual([-71667, 18334, 53333]);
  });
  it("counts money already paid back", () => {
    const [me, , kavin] = tally(["me", "kumar", "kavin"], bills, [{ from: "me", to: "kavin", amount: 53333 }]);
    expect([me!.net, kavin!.net]).toEqual([-18334, 0]);
  });
});

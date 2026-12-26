import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { directSettlements, LedgerError, netBalances } from "./balances";
import { splitExpense } from "./split";

const M = ["a", "b", "c", "d", "e"];

const bill = (id: string, paidBy: string, shares: Record<string, number>) => ({ id, title: id, paidBy, shares });
const plain = (list: ReturnType<typeof directSettlements>) => list.map(({ from, to, amount }) => ({ from, to, amount }));

describe("directSettlements", () => {
  // ids in the order that gives the spare paisa to Prathap, as in the example
  const [p, k, v] = ["1-prathap", "2-kumar", "3-kavin"];
  const trip = [
    bill("Food", p, { [p]: 5000, [k]: 5000 }),
    bill("Petrol", k, { [p]: 50000, [k]: 50000 }),
    bill("Site seeing", v, splitExpense(80000, { mode: "equal", members: [p, k, v] }, v)),
  ];

  it("sets bills off only between the same two people", () => {
    const out = directSettlements(trip);
    expect(plain(out)).toEqual([
      { from: p, to: k, amount: 45000 },
      { from: p, to: v, amount: 26667 },
      { from: k, to: v, amount: 26666 },
    ]);
    expect(out[0]!.lines.map((l) => [l.title, l.amount])).toEqual([["Food", -5000], ["Petrol", 50000]]);
  });

  it("a payment clears its own pair and leaves the others", () => {
    const paid = directSettlements(trip, [{ id: "1", from: p, to: k, amount: 45000 }]);
    expect(plain(paid)).toEqual([{ from: p, to: v, amount: 26667 }, { from: k, to: v, amount: 26666 }]);
    const part = directSettlements(trip, [{ id: "1", from: p, to: k, amount: 40000 }]);
    expect(part[0]).toMatchObject({ from: p, to: k, amount: 5000 });
    expect(part[0]!.lines.at(-1)).toMatchObject({ payment: true, amount: -40000 });
    // paid too much: it comes back the other way
    expect(directSettlements(trip.slice(0, 1), [{ id: "1", from: k, to: p, amount: 6000 }]).map((t) => [t.from, t.to, t.amount])).toEqual([[p, k, 1000]]);
  });

  it("shows nothing for two people who are even", () => {
    expect(directSettlements([bill("x", "a", { b: 100 }), bill("y", "b", { a: 100 })])).toEqual([]);
  });
});

describe("netBalances", () => {
  it("applies settlements", () => {
    const e = [{ paidBy: "a", total: 300, shares: { a: 100, b: 100, c: 100 } }];
    const net = netBalances(e, [{ from: "b", to: "a", amount: 100 }]);
    expect({ ...net }).toEqual({ a: 100, b: 0, c: -100 });
  });

  it("rejects expenses whose shares do not add up", () => {
    expect(() => netBalances([{ paidBy: "a", total: 300, shares: { a: 100, b: 100 } }])).toThrow(LedgerError);
  });

  it("for any ledger: direct payments agree with everyone's balance, and paying them clears all", () => {
    const expense = fc
      .tuple(fc.constantFrom(...M), fc.integer({ min: 1, max: 5_000_000 }), fc.subarray(M, { minLength: 1 }))
      .map(([payer, total, members]) => ({ id: "e", title: "e", paidBy: payer, total, shares: splitExpense(total, { mode: "equal", members }, payer) }));
    const payment = fc.tuple(fc.constantFrom(...M), fc.constantFrom(...M), fc.integer({ min: 1, max: 5_000_000 }))
      .filter(([from, to]) => from !== to)
      .map(([from, to, amount]) => ({ id: "p", from, to, amount }));
    fc.assert(
      fc.property(fc.array(expense, { minLength: 1, maxLength: 30 }), fc.array(payment, { maxLength: 8 }), (expenses, payments) => {
        const net = netBalances(expenses, payments);
        const transfers = directSettlements(expenses, payments);
        const after = { ...net };
        for (const t of transfers) {
          expect(t.amount).toBeGreaterThan(0);
          expect(t.lines.reduce((a, l) => a + l.amount, 0)).toBe(t.amount);
          after[t.from] = (after[t.from] ?? 0) + t.amount;
          after[t.to] = (after[t.to] ?? 0) - t.amount;
        }
        for (const value of Object.values(after)) expect(value).toBe(0);
        expect(new Set(transfers.map((t) => [t.from, t.to].sort().join())).size).toBe(transfers.length);
        expect(directSettlements(expenses, [...payments, ...transfers.map((t, i) => ({ ...t, id: String(i) }))])).toEqual([]);
      }),
      { numRuns: 2_000 },
    );
  });
});

import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { LedgerError, netBalances, simplifyDebts } from "./balances";
import { splitExpense } from "./split";

const M = ["a", "b", "c", "d", "e"];

describe("netBalances + simplifyDebts", () => {
  it("handles a simple dinner", () => {
    const net = netBalances([{ paidBy: "a", total: 300, shares: { a: 100, b: 100, c: 100 } }]);
    expect({ ...net }).toEqual({ a: 200, b: -100, c: -100 });
    expect(simplifyDebts(net)).toEqual([
      { from: "b", to: "a", amount: 100 },
      { from: "c", to: "a", amount: 100 },
    ]);
  });

  it("applies settlements", () => {
    const e = [{ paidBy: "a", total: 300, shares: { a: 100, b: 100, c: 100 } }];
    const net = netBalances(e, [{ from: "b", to: "a", amount: 100 }]);
    expect({ ...net }).toEqual({ a: 100, b: 0, c: -100 });
  });

  it("rejects expenses whose shares do not add up", () => {
    expect(() => netBalances([{ paidBy: "a", total: 300, shares: { a: 100, b: 100 } }])).toThrow(LedgerError);
    expect(() => simplifyDebts({ a: 5, b: -3 })).toThrow(LedgerError);
  });

  it("for any ledger: nets to zero, transfers clear everyone, at most n-1 transfers", () => {
    const expense = fc
      .tuple(fc.constantFrom(...M), fc.integer({ min: 1, max: 5_000_000 }), fc.subarray(M, { minLength: 1 }))
      .map(([payer, total, members]) => ({
        paidBy: payer,
        total,
        shares: splitExpense(total, { mode: "equal", members }, payer),
      }));
    fc.assert(
      fc.property(fc.array(expense, { minLength: 1, maxLength: 30 }), (expenses) => {
        const net = netBalances(expenses);
        expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);
        const transfers = simplifyDebts(net);
        const after = { ...net };
        for (const t of transfers) {
          expect(t.amount).toBeGreaterThan(0);
          expect(t.from).not.toBe(t.to);
          after[t.from] = (after[t.from] ?? 0) + t.amount;
          after[t.to] = (after[t.to] ?? 0) - t.amount;
        }
        for (const v of Object.values(after)) expect(v).toBe(0);
        expect(transfers.length).toBeLessThanOrEqual(Math.max(0, Object.values(net).filter((v) => v !== 0).length - 1));
      }),
      { numRuns: 2_000 },
    );
  });
});

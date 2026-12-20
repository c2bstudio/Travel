import { assertMinor } from "./money";

export class LedgerError extends Error {}

export type LedgerExpense = { paidBy: string; total: number; shares: Record<string, number> };
export type Transfer = { from: string; to: string; amount: number };

/** net = paid - owed + settlements sent - settlements received. Positive means the member is owed money. */
export function netBalances(expenses: LedgerExpense[], settlements: Transfer[] = []): Record<string, number> {
  const net: Record<string, number> = Object.create(null);
  const add = (id: string, n: number) => {
    const v = (net[id] ?? 0) + n;
    assertMinor(v, "balance");
    net[id] = v;
  };
  for (const e of expenses) {
    assertMinor(e.total, "total");
    let owed = 0;
    for (const [id, s] of Object.entries(e.shares)) {
      assertMinor(s, "share");
      owed += s;
      add(id, -s);
    }
    if (owed !== e.total) throw new LedgerError("shares do not add up to the expense total");
    add(e.paidBy, e.total);
  }
  for (const s of settlements) {
    assertMinor(s.amount, "settlement");
    add(s.from, s.amount);
    add(s.to, -s.amount);
  }
  return net;
}

/** Greedy: biggest debtor pays biggest creditor. At most n-1 transfers; not always the true minimum. */
export function simplifyDebts(net: Record<string, number>): Transfer[] {
  const rows = Object.entries(net).filter(([, v]) => v !== 0);
  if (rows.reduce((a, [, v]) => a + BigInt(v), 0n) !== 0n) throw new LedgerError("balances do not net to zero");
  const order = (a: [string, number], b: [string, number]) => Math.abs(b[1]) - Math.abs(a[1]) || (a[0] < b[0] ? -1 : 1);
  const cred = rows.filter(([, v]) => v > 0).sort(order);
  const debt = rows.filter(([, v]) => v < 0).sort(order);
  const out: Transfer[] = [];
  while (cred.length && debt.length) {
    const c = cred[0]!, d = debt[0]!;
    const amount = Math.min(c[1], -d[1]);
    out.push({ from: d[0], to: c[0], amount });
    c[1] -= amount;
    d[1] += amount;
    if (c[1] === 0) cred.shift();
    if (d[1] === 0) debt.shift();
    cred.sort(order);
    debt.sort(order);
  }
  return out;
}

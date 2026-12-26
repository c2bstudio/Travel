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

export type Bill = { id: string; title: string; paidBy: string; shares: Record<string, number> };
/** A positive line adds to what `from` owes; a negative one takes away (a bill the other way, or money already paid). */
export type Line = { id: string; title: string; amount: number; payment: boolean };
export type Direct = Transfer & { lines: Line[] };

/**
 * Who pays whom, bill by bill: a person owes the one who paid for their share. Amounts are set off only
 * between the same two people, so a debt is never moved to someone else.
 */
export function directSettlements(bills: Bill[], payments: (Transfer & { id: string })[] = []): Direct[] {
  const pairs = new Map<string, { a: string; b: string; lines: Line[] }>();
  // `debtor` owes `creditor` this much more; the pair keeps it as seen from a to b
  const owe = (debtor: string, creditor: string, amount: number, id: string, title: string, payment: boolean) => {
    assertMinor(amount, "amount");
    if (debtor === creditor || amount === 0) return;
    const [a, b] = debtor < creditor ? [debtor, creditor] : [creditor, debtor];
    const key = JSON.stringify([a, b]);
    const pair = pairs.get(key) ?? { a, b, lines: [] };
    pairs.set(key, pair);
    pair.lines.push({ id, title, amount: debtor === a ? amount : -amount, payment });
  };
  for (const e of bills) for (const [member, share] of Object.entries(e.shares)) owe(member, e.paidBy, share, e.id, e.title, false);
  // money from X to Y counts like Y owing X
  for (const p of payments) owe(p.to, p.from, p.amount, p.id, "Already paid", true);

  const out: Direct[] = [];
  for (const { a, b, lines } of pairs.values()) {
    const sum = lines.reduce((total, l) => total + l.amount, 0);
    assertMinor(sum, "balance");
    if (sum > 0) out.push({ from: a, to: b, amount: sum, lines });
    if (sum < 0) out.push({ from: b, to: a, amount: -sum, lines: lines.map((l) => ({ ...l, amount: -l.amount })) });
  }
  return out.sort((x, y) => (x.from === y.from ? (x.to < y.to ? -1 : 1) : x.from < y.from ? -1 : 1));
}

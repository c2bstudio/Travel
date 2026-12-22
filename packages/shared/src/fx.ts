// Converts a bill in a foreign currency into the trip currency. Integer maths only.
import { assertMinor, MoneyError } from "./money";

/** Currencies offered for a bill. All have two decimals, so minor units convert one to one. */
export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "LKR"] as const;

/** "83.25" means one unit of the bill's currency is 83.25 of the trip's. */
export function toBase(amountMinor: number, rate: string): number {
  assertMinor(amountMinor);
  const m = /^(\d{1,6})(?:\.(\d{1,8}))?$/.exec(rate);
  if (!m) throw new MoneyError("invalid exchange rate");
  const scaled = BigInt(m[1]! + (m[2] ?? "").padEnd(8, "0"));
  if (scaled === 0n) throw new MoneyError("invalid exchange rate");
  const base = Number((BigInt(amountMinor) * scaled + 50_000_000n) / 100_000_000n);
  assertMinor(base);
  return base;
}

/** Splits `total` in proportion to `shares` so the parts add up exactly (largest remainder, then key order). */
export function proportion(total: number, shares: Record<string, number>): Record<string, number> {
  const keys = Object.keys(shares).sort();
  if (total < 0 || keys.some((k) => shares[k]! < 0)) throw new MoneyError("shares cannot be negative");
  const sum = keys.reduce((n, k) => n + BigInt(shares[k]!), 0n);
  if (sum <= 0n) throw new MoneyError("nothing to divide");
  const parts = keys.map((key) => {
    const product = BigInt(total) * BigInt(shares[key]!);
    return { key, whole: product / sum, rest: product % sum };
  });
  let left = BigInt(total) - parts.reduce((n, p) => n + p.whole, 0n);
  for (const p of [...parts].sort((a, b) => (a.rest === b.rest ? 0 : a.rest > b.rest ? -1 : 1))) {
    if (left === 0n) break;
    p.whole += 1n;
    left -= 1n;
  }
  return Object.fromEntries(parts.map((p) => [p.key, Number(p.whole)]));
}

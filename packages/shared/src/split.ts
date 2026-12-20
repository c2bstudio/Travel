import { assertMinor } from "./money";

export class SplitError extends Error {}

export type SplitInput =
  | { mode: "equal"; members: string[] }
  | { mode: "shares"; weights: Record<string, number> } // non-negative integers, at least one positive
  | { mode: "percent"; basisPoints: Record<string, number> } // integers summing to 10000
  | { mode: "exact"; amounts: Record<string, number> };

const hasOwn = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

/** Divide `total` by integer weights. Leftover units go to the payer first, then ids in ascending order. */
function byWeights(total: number, weights: Record<string, number>, payerId: string): Record<string, number> {
  const ids = Object.keys(weights);
  if (ids.length === 0) throw new SplitError("no members to split between");
  let sum = 0n;
  for (const id of ids) {
    const w = weights[id]!;
    if (!Number.isSafeInteger(w) || w < 0) throw new SplitError("weights must be non-negative integers");
    sum += BigInt(w);
  }
  if (sum === 0n) throw new SplitError("at least one weight must be positive");
  const out: Record<string, number> = Object.create(null); // null prototype: an id like "__proto__" stays plain data
  let given = 0;
  for (const id of ids) {
    out[id] = Number((BigInt(total) * BigInt(weights[id]!)) / sum);
    given += out[id]!;
  }
  // a member with weight 0 owes nothing, so never receives a leftover unit
  const order = ids.filter((id) => id !== payerId && weights[id]! > 0).sort();
  if (hasOwn(weights, payerId) && weights[payerId]! > 0) order.unshift(payerId);
  for (let left = total - given, i = 0; left > 0; left--, i++) out[order[i]!]! += 1; // left < ids.length
  return out;
}

/** Returns each member's share in minor units; shares always add up to `total` exactly. */
export function splitExpense(total: number, input: SplitInput, payerId: string): Record<string, number> {
  assertMinor(total, "total");
  if (total <= 0) throw new SplitError("total must be positive");
  switch (input.mode) {
    case "equal": {
      if (new Set(input.members).size !== input.members.length) throw new SplitError("duplicate member");
      return byWeights(total, Object.fromEntries(input.members.map((m) => [m, 1])), payerId);
    }
    case "shares":
      return byWeights(total, input.weights, payerId);
    case "percent": {
      const sum = Object.values(input.basisPoints).reduce((a, b) => a + b, 0);
      if (sum !== 10000) throw new SplitError("percentages must add up to 100");
      return byWeights(total, input.basisPoints, payerId);
    }
    case "exact": {
      let sum = 0;
      for (const [id, a] of Object.entries(input.amounts)) {
        assertMinor(a, `amount for ${id}`);
        if (a < 0) throw new SplitError("amounts cannot be negative");
        sum += a;
      }
      if (sum !== total) throw new SplitError("amounts must add up to the total");
      return { ...input.amounts };
    }
  }
}

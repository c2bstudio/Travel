// Money is an integer count of minor units (paise, cents). Never a float.

export class MoneyError extends Error {}

export function assertMinor(n: number, label = "amount"): void {
  if (!Number.isSafeInteger(n)) throw new MoneyError(`${label} must be a safe integer`);
}

export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;
}

/** "12.5" -> 1250 for INR. Rejects more decimals than the currency has and any non-numeric text. */
export function parseMajor(text: string, currency: string): number {
  const digits = currencyDigits(currency);
  const m = /^(\d{1,13})(?:\.(\d+))?$/.exec(text.trim());
  if (!m) throw new MoneyError("invalid amount");
  const frac = m[2] ?? "";
  if (frac.length > digits) throw new MoneyError(`too many decimals for ${currency}`);
  const minor = Number(m[1] + frac.padEnd(digits, "0"));
  assertMinor(minor);
  return minor;
}

/** Display only. Never feed the result back into arithmetic. */
export function formatMinor(minor: number, currency: string, locale = "en-IN"): string {
  assertMinor(minor);
  const d = currencyDigits(currency);
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 10 ** d);
}

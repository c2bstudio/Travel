// Small things the trip screens compute, kept here so they are tested.
import { formatMinor, parseMajor } from "./money";
import type { SplitInput } from "./split";

const VPA = /^[\w.-]{2,64}@[A-Za-z]{2,32}$/;

/** A payment link any UPI app opens. Trailmate never moves the money. null if the id or amount is not usable. */
export function upiLink(upi: string, payee: string, minor: number): string | null {
  if (!VPA.test(upi) || !Number.isSafeInteger(minor) || minor <= 0) return null;
  const amount = `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
  return `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent(payee)}&am=${amount}&cu=INR&tn=Trailmate`;
}

/** Google Maps from where you are through the stops in order. Maps takes nine stops before the destination. */
export function dayRoute(stops: { lat: number; lng: number }[]): string | null {
  const points = stops.slice(0, 10).map((s) => `${s.lat},${s.lng}`);
  const last = points.pop();
  if (!last) return null;
  const via = points.length ? `&waypoints=${encodeURIComponent(points.join("|"))}` : "";
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(last)}${via}`;
}

/** "2026-12-24" plus n days, as the same kind of text. Dates have no time zone here. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

/** How many day tabs a plan shows: the trip's own length, or enough for the latest stop. */
export function dayCount(startsOn: string | null, endsOn: string | null, stopDays: number[]): number {
  const booked = startsOn && endsOn ? (Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000 + 1 : 1;
  return Math.max(booked, ...stopDays.map((d) => d + 1));
}

export type Mode = "equal" | "exact" | "shares" | "percent";

/** Turns what was typed on the bill screen into a split, or says what is still wrong with it. */
export function billSplit(mode: Mode, total: number, ids: string[], typed: Record<string, string>, left: string[]): { split: SplitInput } | { problem: string } {
  if (mode === "equal") {
    const members = ids.filter((id) => !left.includes(id));
    return members.length ? { split: { mode, members } } : { problem: "Pick at least one person" };
  }
  const values: Record<string, number> = {};
  for (const id of ids) {
    const text = typed[id]?.trim() || (mode === "shares" ? "1" : "0");
    try {
      // percentages have two decimals, the same as rupees, which gives basis points
      const value = mode === "shares" ? (/^\d{1,4}$/.test(text) ? Number(text) : NaN) : parseMajor(text, "INR");
      if (!Number.isSafeInteger(value)) throw new Error("not a whole number");
      if (value > 0) values[id] = value;
    } catch {
      return { problem: mode === "shares" ? "Shares are whole numbers, like 1 or 2" : "Use numbers like 250 or 33.50" };
    }
  }
  const sum = Object.values(values).reduce((a, b) => a + b, 0);
  if (!sum) return { problem: "Give at least one person a share" };
  if (mode === "shares") return { split: { mode, weights: values } };
  const want = mode === "percent" ? 10_000 : total;
  if (sum !== want) {
    const gap = Math.abs(want - sum);
    const amount = mode === "percent" ? `${gap / 100}%` : formatMinor(gap, "INR");
    return { problem: sum < want ? `${amount} still to share out` : `${amount} more than the ${mode === "percent" ? "whole" : "bill"}` };
  }
  return { split: mode === "percent" ? { mode, basisPoints: values } : { mode, amounts: values } };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "Fri 12" */
export const dayName = (date: string) => `${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]} ${Number(date.slice(8))}`;

/** "12 to 14 Jan", "30 Dec to 1 Jan", "12 Jan", or nothing for a trip with no dates. */
export function dateRange(startsOn: string | null, endsOn: string | null): string {
  if (!startsOn || !endsOn) return "";
  const day = (d: string) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
  if (startsOn === endsOn) return day(startsOn);
  return startsOn.slice(0, 7) === endsOn.slice(0, 7) ? `${Number(startsOn.slice(8))} to ${day(endsOn)}` : `${day(startsOn)} to ${day(endsOn)}`;
}

/** What a "mark as paid" was decided on. `newest` is the last payment like it already on record, so others do not change the id. */
export const paymentSeed = (trip: string, t: { from: string; to: string; amount: number }, newest = "") =>
  [trip, t.from, t.to, t.amount, newest].join(":");

/** A UUID (version 4 layout) made from a hex digest. */
export const uuidFrom = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;

/** Where each person's balance comes from: what they paid, their share, and money already passed between people. */
export function tally(
  members: string[],
  expenses: { amount: number; paidBy: string; voided: boolean; shares: Record<string, number> | null }[],
  payments: { from: string; to: string; amount: number }[],
) {
  return members.map((id) => {
    const live = expenses.filter((e) => !e.voided);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const paid = sum(live.filter((e) => e.paidBy === id).map((e) => e.amount));
    const share = sum(live.map((e) => e.shares?.[id] ?? 0));
    const sent = sum(payments.filter((p) => p.from === id).map((p) => p.amount));
    const received = sum(payments.filter((p) => p.to === id).map((p) => p.amount));
    return { id, paid, share, sent, received, net: paid - share + sent - received };
  });
}

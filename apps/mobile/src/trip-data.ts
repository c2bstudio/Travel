// What the trip screens share: the shape of a trip, loading it, and money as text.
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useRef, useState } from "react";
import { formatMinor } from "@trailmate/shared";
import { flush, notSaved, readSealed } from "./api";
import { waiting, type Queued } from "./outbox";

export type Member = { id: string; name: string; role: "owner" | "member" | "guest"; upi: string | null };
export type Stop = { id: string; day: number | null; time: string | null; placeId: string; name: string; category: string; lat: number; lng: number };
export type Expense = { id: string; title: string; amount: number; paidBy: string; voided: boolean; shares: Record<string, number> | null };
export type TripView = {
  trip: { id: string; name: string; startsOn: string | null; endsOn: string | null };
  me: string;
  members: Member[];
  items: Stop[];
  expenses: Expense[];
  payments: { id: string; from: string; to: string; amount: number }[];
  balances: Record<string, number>;
  transfers: { from: string; to: string; amount: number }[];
  // the bills and payments behind each transfer, keyed "from:to"; missing in a copy saved by an earlier version
  breakdown?: Record<string, { id: string; title: string; amount: number; payment: boolean }[]>;
};

export const money = (minor: number) => formatMinor(minor, "INR");
export const nameOf = (t: TripView, member: string) => (member === t.me ? "You" : t.members.find((m) => m.id === member)?.name ?? "Someone");

/** Loads when the screen comes to the front. Only the newest answer counts, and a failed refresh keeps what is shown. */
export function useTrip(id: string) {
  const [data, setData] = useState<{ trip: TripView; offline: boolean; queued: Queued[] }>();
  const [error, setError] = useState("");
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    setError("");
    try {
      const refused = await flush();
      const got = await readSealed<TripView>(`/trips/${id}/view`);
      const queued = (await waiting()).filter((q) => q.path.startsWith(`/trips/${id}/`));
      if (mine !== latest.current) return;
      setData({ trip: got.data, offline: got.offline, queued });
      // not marked as seen here: only some of these screens show it. The list of trips does.
      setError(notSaved(refused));
    } catch (e) {
      if (mine === latest.current) setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }, [id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  return { data, error, reload: load };
}

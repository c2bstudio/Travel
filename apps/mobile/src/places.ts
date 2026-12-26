// What the discover screens share: the data shapes, where the phone is, photos and loading.
import * as Location from "expo-location";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import type { Filters } from "@trailmate/shared";
import { api } from "./api";
import { ask } from "./Dialog";
import type { IconName } from "./icons";
import { holder, recall, remember } from "./outbox";

export type Centre = { lat: number; lng: number; label: string };
export type Photo = { src: string; page: string; credit: string; license: string; nearby: boolean };
export type Summary = { id: string; name: string; distanceM: number; openNow: boolean | null; why: string; rating: number | null; reviewCount: number; photo?: Photo | null };
export type Review = { id: string; author: string; rating: number; body: string | null; at: string };
export type Detail = {
  id: string; name: string; category: string; lat: number; lng: number; openNow: boolean | null; hours: string | null;
  phone: string | null; website: string | null; address: string | null; description: string | null; details: [string, string][];
  rating: number | null; reviewCount: number; stars: number[]; reviews: Review[];
};
export type InTrip = { id: string; name: string; items: string[]; days: number[] };
export type Mine = { saved: boolean; review: { id: string; rating: number; body: string } | null; trips: InTrip[] };
export type Google =
  | { status: "off" | "none" | "limit" | "unavailable" }
  | { status: "ok"; name: string | null; rating: number | null; ratingCount: number; openNow: boolean | null; hours: string[]; url: string | null;
      reviews: { author: string; authorUrl: string | null; rating: number | null; when: string; text: string }[] };

export type AppRoutes = {
  Tabs: undefined;
  NewTrip: { name?: string } | undefined;
  Trip: { id: string };
  AddBill: { id: string };
  Members: { id: string };
  Settle: { id: string };
  Plan: { id: string };
  Emergency: undefined;
  Saved: undefined;
  Preferences: undefined;
  Security: undefined;
  DeleteAccount: undefined;
  Credits: undefined;
  Search: { centre: Centre };
  List: { category: string; centre: Centre; filters: Filters };
  Filters: { category: string; centre: Centre; filters: Filters };
  Place: { id: string; distanceM?: number };
  Reviews: { id: string; name: string };
  WriteReview: { id: string; name: string };
};

export const CATEGORIES: Record<string, { label: string; icon: IconName }> = {
  attraction: { label: "Sights", icon: "landmark" },
  restaurant: { label: "Food", icon: "utensils" },
  viewpoint: { label: "Views", icon: "mountain" },
  stay: { label: "Stays", icon: "bed-double" },
  petrol: { label: "Fuel", icon: "fuel" },
  hospital: { label: "Hospitals", icon: "hospital" },
  pharmacy: { label: "Pharmacy", icon: "pill" },
  atm: { label: "Cash", icon: "banknote" },
};

export const km = (metres: number) => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`);

/** Used until the phone says where it is, and when it may not. */
export const PANAJI: Centre = { lat: 15.4909, lng: 73.8278, label: "Panaji" };

let declined = false; // "Not now" holds until the app is next started
let asking: Promise<boolean> | undefined; // two screens asking at once share one box

/** Says why in the app's own words before the phone's permission box, which only the phone can draw. */
async function allowed() {
  const now = await Location.getForegroundPermissionsAsync();
  if (now.granted) return true;
  if (declined || !now.canAskAgain) return false;
  const yes = await new Promise<boolean>((done) => ask("Show places near you?", "Trailmate uses your location to sort places by distance. It is rounded to about 100 metres before it is sent.", [
    { text: "Continue", onPress: () => done(true) },
    { text: "Not now", style: "cancel", onPress: () => done(false) },
  ]));
  declined = !yes;
  return yes && (await Location.requestForegroundPermissionsAsync()).granted;
}

/** null when the person has said no, location is off, or no fix arrives in time. */
export async function locate(): Promise<Centre | null> {
  try {
    if (!(await (asking ??= allowed().finally(() => (asking = undefined))))) return null;
    const found = (await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 }))
      ?? (await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, mayShowUserSettingsDialog: false }),
        new Promise<null>((done) => setTimeout(done, 8000, null)),
      ]));
    return found ? { lat: found.coords.latitude, lng: found.coords.longitude, label: "you" } : null;
  } catch {
    return null;
  }
}

/** Only web and phone links are opened, whatever the data says. */
export function open(url: string) {
  if (/^(https?|tel):/.test(url)) void Linking.openURL(url).catch(() => {});
}

export type Recent = { name: string; detail: string } & ({ id: string } | { lat: number; lng: number });
export const recents = () => recall<Recent[]>("recent").then((list) => list ?? [], () => [] as Recent[]);
export async function addRecent(item: Recent) {
  const at = holder(); // whoever signs in while the list is read gets nothing of it
  const rest = (await recents()).filter((r) => r.name !== item.name || r.detail !== item.detail);
  await remember("recent", [item, ...rest].slice(0, 5), at).catch(() => {});
}

const seen = new Map<string, Photo | null>(); // for this run of the app: scrolling back asks nothing again

/** The list sends photos it already knows. The rest are asked for as their cards appear. */
export function usePhoto(id: string, known?: Photo | null) {
  const [photo, setPhoto] = useState<Photo | null | undefined>(known !== undefined ? known : seen.get(id));
  useEffect(() => {
    const have = known !== undefined ? known : seen.get(id);
    setPhoto(have);
    if (have !== undefined) return;
    let current = true;
    api<{ photo: Photo | null; unavailable?: boolean }>(`/places/${id}/photo`).then((r) => {
      if (!r.unavailable) seen.set(id, r.photo);
      if (current) setPhoto(r.photo);
    }, () => {}); // a missing picture is not worth a message
    return () => { current = false; };
  }, [id, known]);
  return photo?.src.startsWith("https://") ? photo : undefined;
}

/** Loads when the screen comes to the front. Only the newest answer counts, and a failed refresh keeps what is shown. */
export function useLoad<T>(path: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    setError("");
    api<T>(path).then(
      (got) => { if (mine === latest.current) setData(got); },
      (e: Error) => { if (mine === latest.current) setError(e.message); },
    );
  }, [path]);
  useFocusEffect(load);
  return { data, error, reload: load };
}

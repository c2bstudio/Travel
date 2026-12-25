// Emergency [24]: 112 first, then the nearest of what was saved with the offline areas. Works with no signal.
import { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import type { IconName } from "./icons";
import { savedPlaces } from "./outbox";
import { km, locate, open, PANAJI, type Centre } from "./places";
import { Page } from "./TripGate";
import { colors, font, Row, s } from "./ui";

export type Saved = { id: string; name: string; kind: string; lat: number; lng: number; phone: string | null; hours: string | null };

/** Metres, near enough for sorting what is around you. */
export const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  Math.round(Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((b.lat * Math.PI) / 180)) * 111_200);

const WANTED: [kind: string, icon: IconName, tone: string][] = [
  ["hospital", "hospital", colors.tangerine], ["pharmacy", "pill", colors.mint], ["petrol", "fuel", colors.yellow], ["atm", "banknote", colors.pink],
];

const call = (number: string) => void Linking.openURL(`tel:${number.replace(/[^\d+]/g, "")}`).catch(() => {});

export function Emergency({ navigation }: { navigation: { goBack: () => void } }) {
  const [places, setPlaces] = useState<Saved[]>();
  const [here, setHere] = useState<Centre>();
  useEffect(() => {
    void savedPlaces<Saved>().then(setPlaces);
    void locate().then((at) => at && setHere(at));
  }, []);
  const from = here ?? PANAJI;
  const nearest = WANTED.flatMap(([kind, icon, tone]) => {
    const found = (places ?? []).filter((p) => p.kind === kind).sort((a, b) => metres(a, from) - metres(b, from))[0];
    return found ? [{ ...found, icon, tone }] : [];
  });

  return (
    <Page title="Emergency" onBack={() => navigation.goBack()} loading={false} error="" onRetry={() => {}}>
      <Pressable accessibilityRole="button" accessibilityLabel="Call 112: police, ambulance and fire" onPress={() => call("112")} style={e.sos}>
        <Text style={e.big}>Call 112</Text>
        <Text style={e.small}>Police, ambulance and fire across India</Text>
      </Pressable>
      {nearest.map((p) => (
        <Row key={p.id} icon={p.icon} tone={p.tone} title={p.name}
          sub={`${km(metres(p, from))}${here ? "" : " from Panaji"}${p.hours === "24/7" ? ", open all day" : p.hours ? `, ${p.hours}` : ""}`}
          action={p.phone ? "Call" : "Go"}
          onPress={() => (p.phone ? call(p.phone) : open(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`))} />
      ))}
      <View><Text style={s.muted}>{places && !nearest.length ? "Nothing saved yet. Save an area under Offline map and the nearest hospital, fuel and cash will be listed here, even without signal." : "Saved on your phone, so it opens without signal."}</Text></View>
    </Page>
  );
}

const e = StyleSheet.create({
  sos: { backgroundColor: colors.danger, borderRadius: 24, padding: 20, gap: 4 },
  big: { color: "#fff", fontFamily: font.heavy, fontSize: 40, lineHeight: 46 },
  small: { color: "#fff", fontFamily: font.medium, fontSize: 15 },
});

// The profile tab [25], saved places [26] and photo credits [29].
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import { Directory } from "expo-file-system";
import { Image } from "expo-image";
import { useCallback, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { api, readSealed } from "./api";
import { CATEGORIES, useLoad, type AppRoutes } from "./places";
import { Page } from "./TripGate";
import { colors, font, Row, s, Title, useAction } from "./ui";

const CREDITS = [
  "Dudhsagar Falls: Hsp wiki, CC BY-SA 4.0", "Palolem, Hampi, Basilica of Bom Jesus: iMahesh, CC BY-SA 4.0",
  "Varkala Beach: Kondephy, CC BY-SA 4.0", "Fort Aguada: Nanasur, CC BY-SA 3.0",
];

/** How many map areas are on the phone. Expo Go has no map library, so there it is unknown. */
async function areas() {
  // through the map screen: a second `require` of the library itself loads a second copy of it and crashes
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- an import would crash Expo Go at start
  return (require("./OfflineMap") as typeof import("./OfflineMap")).areaCount();
}

export function Profile({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  const navigation = useNavigation<NativeStackNavigationProp<AppRoutes>>();
  const [counts, setCounts] = useState<{ trips?: number; saved?: number; offline?: number }>({});
  const { busy, message, setMessage, run } = useAction();

  useFocusEffect(useCallback(() => {
    // counts only, so no fingerprint is asked; the trip list travels sealed because it holds balances
    void readSealed<{ trips: unknown[] }>("/trips/view").then(({ data }) => setCounts((c) => ({ ...c, trips: data.trips.length })), () => {});
    void api<{ places: unknown[] }>("/me/saved").then(({ places }) => setCounts((c) => ({ ...c, saved: places.length })), () => {});
    void areas().then((offline) => setCounts((c) => ({ ...c, offline })), () => {});
  }, []));

  const download = () => void run(async () => {
    // the person picks the folder first: closing the picker fetches nothing
    const folder = await Directory.pickDirectoryAsync().catch(() => null);
    if (!folder) return;
    const data = await api("/account/export", "POST", {});
    await folder.createFile("trailmate-my-data.json", "application/json").write(JSON.stringify(data, null, 2));
    setMessage("Saved as trailmate-my-data.json. It holds your email and trip details, so keep it private.");
  });

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Image source={require("../assets/photos/varkala.jpg")} style={m.hero} contentFit="cover" accessible={false} />
      <Title>{name}</Title>
      <View style={m.counts}>
        {([["trips", colors.tangerine], ["saved", colors.mint], ["offline", colors.yellow]] as const).map(([what, tone]) => (
          <View key={what} accessible style={[m.count, { backgroundColor: tone }]}>
            <Text style={m.number}>{counts[what] ?? "–"}</Text>
            <Text style={s.text}>{what}</Text>
          </View>
        ))}
      </View>
      {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
      <Row icon="bookmark" tone={colors.tangerine} title="Saved places" onPress={() => navigation.navigate("Saved")} />
      <Row icon="sliders-horizontal" tone={colors.mint} title="Travel preferences" onPress={() => navigation.navigate("Preferences")} />
      <Row icon="shield-check" tone={colors.yellow} title="Security" onPress={() => navigation.navigate("Security")} />
      <Row icon="download" tone={colors.pink} title="Download my data" sub={busy ? "Working…" : undefined} onPress={download} />
      <Row icon="camera" tone={colors.tangerine} title="Photo credits" onPress={() => navigation.navigate("Credits")} />
      <Row icon="log-out" tone={colors.mint} title="Sign out" onPress={onSignOut} />
    </ScrollView>
  );
}

export function SavedPlaces({ navigation }: NativeStackScreenProps<AppRoutes, "Saved">) {
  const { data, error, reload } = useLoad<{ places: { id: string; name: string; category: string }[] }>("/me/saved");
  return (
    <Page title="Saved places" onBack={() => navigation.goBack()} loading={!data} error={error} onRetry={reload}>
      {error ? <Text accessibilityLiveRegion="polite" style={s.message}>{error}</Text> : null}
      {data?.places.length === 0 ? <Text style={s.muted}>Nothing saved yet. Open a place and press Save.</Text> : null}
      {data?.places.map((p) => (
        <Row key={p.id} icon={CATEGORIES[p.category]?.icon ?? "map-pin"} title={p.name} sub={CATEGORIES[p.category]?.label} onPress={() => navigation.navigate("Place", { id: p.id })} />
      ))}
    </Page>
  );
}

export function Credits({ navigation }: NativeStackScreenProps<AppRoutes, "Credits">) {
  return (
    <Page title="Photo credits" onBack={() => navigation.goBack()} loading={false} error="" onRetry={() => {}}>
      {CREDITS.map((c) => <Row key={c} icon="camera" title={c.split(":")[0]!} sub={c.slice(c.indexOf(":") + 2)} />)}
      <Text style={s.muted}>From Wikimedia Commons, cropped to fit. Map data © OpenStreetMap contributors. Icons by Lucide.</Text>
    </Page>
  );
}

const m = StyleSheet.create({
  hero: { height: 160, borderRadius: 28 },
  counts: { flexDirection: "row", gap: 10 },
  count: { flex: 1, alignItems: "center", borderRadius: 20, paddingVertical: 12 },
  number: { color: colors.ink, fontFamily: font.heavy, fontSize: 28 },
});

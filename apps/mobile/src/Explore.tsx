// Explore and search [08, 10].
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { discoverQuery, NO_FILTERS, type Filters } from "@trailmate/shared";
import { api } from "./api";
import { addRecent, CATEGORIES, km, locate, PANAJI, recents, type AppRoutes, type Centre, type Recent, type Summary } from "./places";
import { Button, colors, font, Header, Icon, Press, Rise, s, Title } from "./ui";

type Tile = { category: string; label: string; sub?: string; photo?: number; tone?: string; light?: boolean; height: number; flex: number };

const ROWS: Tile[][] = [
  [{ category: "attraction", label: "Sights", sub: "Forts, churches, falls", photo: require("../assets/photos/aguada.jpg") as number, height: 190, flex: 3 },
    { category: "restaurant", label: "Food", tone: colors.tangerine, light: true, height: 190, flex: 2 }],
  [{ category: "stay", label: "Stays", tone: colors.violet, light: true, height: 130, flex: 2 },
    { category: "viewpoint", label: "Views", photo: require("../assets/photos/falls.jpg") as number, height: 130, flex: 3 }],
  [{ category: "petrol", label: "Fuel", tone: colors.yellow, height: 100, flex: 1 }, { category: "atm", label: "Cash", tone: colors.mint, height: 100, flex: 1 }],
  [{ category: "hospital", label: "Hospitals", tone: colors.pink, height: 100, flex: 1 }, { category: "pharmacy", label: "Pharmacy", tone: colors.card, height: 100, flex: 1 }],
];

export function Explore({ name }: { name: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<AppRoutes>>();
  const [centre, setCentre] = useState<Centre>(PANAJI);
  useEffect(() => { void locate().then((here) => here && setCentre(here)); }, []);

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Title>Hi {name.split(" ")[0]},{"\n"}pick a day out</Title>
      <Press accessibilityLabel="Search places and towns" onPress={() => navigation.navigate("Search", { centre })} style={e.search}>
        <Icon name="search" color={colors.muted} />
        <Text style={s.muted}>Where to? Around {centre.label}</Text>
      </Press>
      {ROWS.map((row, i) => (
        <Rise key={row[0]!.category} index={i}>
          <View style={e.row}>
            {row.map((tile) => (
              <View key={tile.category} style={{ flex: tile.flex }}>
                <Press accessibilityLabel={`${tile.label} near ${centre.label}`} onPress={() => navigation.navigate("List", { category: tile.category, centre, filters: NO_FILTERS })}
                  style={[e.tile, { height: tile.height, backgroundColor: tile.tone ?? colors.ink }]}>
                  {tile.photo ? <Image source={tile.photo} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} /> : null}
                  {tile.photo ? <View style={e.shade} /> : <Icon name={CATEGORIES[tile.category]!.icon} size={30} color={tile.light ? "#fff" : colors.ink} />}
                  <View style={{ marginTop: "auto" }}>
                    <Text style={[e.tileLabel, Boolean(tile.light || tile.photo) && s.onFill]}>{tile.label}</Text>
                    {tile.sub ? <Text style={[s.muted, s.onFill]}>{tile.sub}</Text> : null}
                  </View>
                </Press>
              </View>
            ))}
          </View>
        </Rise>
      ))}
    </ScrollView>
  );
}

type Hint = { id: string; name: string; category: string };
type Town = { name: string; detail: string; lat: number; lng: number };

export function Search({ navigation, route }: NativeStackScreenProps<AppRoutes, "Search">) {
  const { centre } = route.params;
  const [q, setQ] = useState("");
  const [hints, setHints] = useState<Hint[]>([]);
  const [towns, setTowns] = useState<Town[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [note, setNote] = useState("");
  const latest = useRef(0); // only the newest answer may change the screen
  const at = `lat=${centre.lat.toFixed(3)}&lng=${centre.lng.toFixed(3)}`;

  useEffect(() => { void recents().then(setRecent); }, []);

  const [kind, setKind] = useState("attraction");
  const [suggested, setSuggested] = useState<Summary[]>();
  useEffect(() => {
    let current = true;
    setSuggested(undefined);
    api<{ places: Summary[] }>(discoverQuery(centre, kind, NO_FILTERS, 0, 8)).then(
      (r) => { if (current) setSuggested(r.places); },
      () => { if (current) setSuggested([]); }, // the search box says what is wrong when it is used
    );
    return () => { current = false; };
  }, [centre, kind]);

  useEffect(() => {
    const mine = ++latest.current;
    setTowns([]);
    setNote("");
    setHints([]); // the last words' results are not offered under new ones
    if (q.trim().length < 2) return;
    // suggestions come from our own listings, so they may follow the typing
    const timer = setTimeout(() => {
      api<{ places: Hint[] }>(`/suggest?q=${encodeURIComponent(q.trim())}&${at}`).then(
        (r) => { if (mine === latest.current) { setHints(r.places); setNote(r.places.length ? "" : "No place by that name. Press search to look for a town."); } },
        (e: Error) => { if (mine === latest.current) setNote(e.message); },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [q, at]);

  // towns come from OpenStreetMap, which allows one look-up per press, not one per letter
  const submit = () => {
    if (q.trim().length < 2) return;
    const mine = ++latest.current;
    setNote("Searching…");
    api<{ places: Hint[]; locations: Town[]; locationsUnavailable: boolean }>(`/search?q=${encodeURIComponent(q.trim())}&${at}`).then(
      (r) => {
        if (mine !== latest.current) return;
        setHints(r.places);
        setTowns(r.locations);
        setNote(r.locationsUnavailable ? "Town search is busy. Places are shown." : r.places.length || r.locations.length ? "" : "Nothing found");
      },
      (e: Error) => { if (mine === latest.current) setNote(e.message); },
    );
  };

  const openPlace = (id: string, label: string, detail: string) => {
    void addRecent({ id, name: label, detail });
    navigation.replace("Place", { id });
  };
  const openTown = (town: { name: string; detail: string; lat: number; lng: number }) => {
    void addRecent(town);
    navigation.replace("List", { category: "attraction", centre: { lat: town.lat, lng: town.lng, label: town.name }, filters: NO_FILTERS as Filters });
  };

  const row = (key: string, icon: "clock" | "map-pin", title: string, detail: string, onPress: () => void) => (
    <Press key={key} accessibilityLabel={`${title}, ${detail}`} onPress={onPress} style={e.result}>
      <View style={e.resultIcon}><Icon name={icon} /></View>
      <View style={{ flex: 1 }}>
        <Text style={e.resultTitle} numberOfLines={1}>{title}</Text>
        <Text style={s.muted} numberOfLines={1}>{detail}</Text>
      </View>
    </Press>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Header title="Search" onBack={() => navigation.goBack()} />
        <View style={e.search}>
          <Icon name="search" color={colors.muted} />
          <TextInput autoFocus accessibilityLabel="Place or town name" placeholder="Place or town" placeholderTextColor={colors.muted} value={q} onChangeText={setQ}
            maxLength={80} returnKeyType="search" onSubmitEditing={submit} style={[s.input, { flex: 1 }]} />
        </View>
        {note ? <Text accessibilityLiveRegion="polite" style={s.message}>{note}</Text> : null}
        {hints.map((h) => row(h.id, "map-pin", h.name, CATEGORIES[h.category]?.label ?? "Place", () => openPlace(h.id, h.name, CATEGORIES[h.category]?.label ?? "Place")))}
        {towns.map((t) => row(`${t.lat},${t.lng}`, "map-pin", t.name, t.detail, () => openTown(t)))}
        {q.trim().length < 2 && recent.length ? <Text accessibilityRole="header" style={s.heading}>Recent</Text> : null}
        {q.trim().length < 2 ? recent.map((r) => row(`${r.name}|${r.detail}`, "clock", r.name, r.detail, () => ("id" in r ? openPlace(r.id, r.name, r.detail) : openTown(r)))) : null}
        {q.trim().length < 2 ? (
          <>
            <Text accessibilityRole="header" style={s.heading}>Suggested near {centre.label}</Text>
            <View style={s.row}>
              {["attraction", "restaurant", "stay", "viewpoint"].map((c) => <Button key={c} title={CATEGORIES[c]!.label} small selected={kind === c} onPress={() => setKind(c)} />)}
            </View>
            {suggested === undefined ? <Text style={s.muted}>Loading…</Text> : suggested.length === 0 ? <Text style={s.muted}>Nothing to suggest here.</Text> : null}
            {suggested?.map((p) => {
              const detail = [p.rating === null ? "" : `${p.rating.toFixed(1)} from ${p.reviewCount} review${p.reviewCount === 1 ? "" : "s"}`, km(p.distanceM), p.openNow ? "open now" : ""].filter(Boolean).join(", ");
              return row(p.id, "map-pin", p.name, detail, () => openPlace(p.id, p.name, CATEGORIES[kind]!.label));
            })}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const e = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 18, borderRadius: 20, backgroundColor: colors.card },
  row: { flexDirection: "row", gap: 12 },
  tile: { borderRadius: 24, padding: 14, overflow: "hidden", justifyContent: "space-between" },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(29,22,80,0.38)" },
  tileLabel: { fontFamily: font.bold, fontSize: 19, color: colors.ink },
  result: { flexDirection: "row", alignItems: "center", gap: 14, padding: 12, borderRadius: 24, backgroundColor: colors.card },
  resultIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.mint, alignItems: "center", justifyContent: "center" },
  resultTitle: { fontFamily: font.medium, fontSize: 16, color: colors.ink },
});

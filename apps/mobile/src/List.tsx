// The ranked list and its filters [09, 11, 31].
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Image } from "expo-image";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { discoverQuery, NO_FILTERS, type Filters } from "@trailmate/shared";
import { api } from "./api";
import { CATEGORIES, km, usePhoto, type AppRoutes, type Summary } from "./places";
import { Button, colors, Empty, font, Header, Icon, Press, s } from "./ui";

const CARD = 160;

const Card = memo(function Card({ place, category, onOpen }: { place: Summary; category: string; onOpen: (p: Summary) => void }) {
  const photo = usePhoto(place.id, place.photo);
  const state = place.openNow === true ? "Open now" : place.openNow === false ? "Closed" : "";
  const sub = [km(place.distanceM), state, photo?.nearby ? "photo taken nearby" : ""].filter(Boolean).join(", ");
  return (
    <Press accessibilityLabel={`${place.name}, ${sub}${place.rating === null ? "" : `, rated ${place.rating}`}`} onPress={() => onOpen(place)} style={l.card}>
      {photo ? <Image source={{ uri: photo.src }} recyclingKey={place.id} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} accessible={false} />
        : <View style={l.blank}><Icon name={CATEGORIES[category]?.icon ?? "map-pin"} size={44} color="#ffffff" /></View>}
      <View style={l.shade} />
      {place.rating === null ? null : <Text style={l.badge}>{place.rating.toFixed(1)}</Text>}
      <View style={{ marginTop: "auto" }}>
        <Text style={l.name} numberOfLines={1}>{place.name}</Text>
        <Text style={l.sub} numberOfLines={1}>{sub}</Text>
      </View>
    </Press>
  );
});

export function List({ navigation, route }: NativeStackScreenProps<AppRoutes, "List">) {
  const { category, centre, filters } = route.params;
  const [places, setPlaces] = useState<Summary[]>();
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const latest = useRef(0); // a page asked for with other filters is thrown away
  const busy = useRef(false);

  const load = useCallback((offset: number) => {
    if (offset && busy.current) return;
    const mine = ++latest.current;
    busy.current = true;
    setLoading(true);
    setError("");
    api<{ places: Summary[]; nextOffset: number | null }>(discoverQuery(centre, category, filters, offset)).then(
      (r) => {
        if (mine !== latest.current) return;
        setPlaces((have) => (offset && have ? [...have, ...r.places.filter((p) => !have.some((h) => h.id === p.id))] : r.places));
        setNext(r.nextOffset);
        busy.current = false;
        setLoading(false);
      },
      (e: Error) => {
        if (mine !== latest.current) return;
        setError(e.message);
        busy.current = false;
        setLoading(false);
      },
    );
  }, [centre, category, filters]);

  useEffect(() => {
    setPlaces(undefined);
    setNext(null);
    busy.current = false;
    load(0);
  }, [load]);

  const openPlace = useCallback((p: Summary) => navigation.navigate("Place", { id: p.id, distanceM: p.distanceM }), [navigation]);
  const set = (change: Partial<Filters>) => navigation.setParams({ filters: { ...filters, ...change } });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <FlatList
        data={places ?? []}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => <Card place={item} category={category} onOpen={openPlace} />}
        contentContainerStyle={s.page}
        initialNumToRender={5}
        windowSize={7}
        onEndReachedThreshold={0.6}
        onEndReached={() => { if (next !== null && !error) load(next); }}
        ListHeaderComponent={
          <View style={{ gap: 12 }}>
            <Header title={`${CATEGORIES[category]?.label ?? "Places"} near ${centre.label}`} onBack={() => navigation.goBack()} />
            <View style={s.row}>
              <Button small title="Filters" onPress={() => navigation.navigate("Filters", { category, centre, filters })} />
              <Button small title="Open now" selected={filters.open_now} onPress={() => set({ open_now: !filters.open_now })} />
              <Button small title={`Within ${filters.radius / 1000} km`} onPress={() => navigation.navigate("Filters", { category, centre, filters })} />
            </View>
          </View>
        }
        ListEmptyComponent={
          loading ? <View style={{ gap: 12 }} accessibilityLabel="Loading places">{[0, 1, 2].map((i) => <View key={i} style={l.skeleton} />)}</View>
            : error ? <Empty icon="wifi-off" tone={colors.pink} text={error} action="Try again" onPress={() => load(0)} />
              : places ? (
                filters.radius < 50_000
                  ? <Empty icon="map-pin" text="Nothing matches here." action="Search 50 km" onPress={() => set({ radius: 50_000 })} />
                  : <Empty icon="map-pin" text="Nothing matches, even within 50 km." action="Clear filters" onPress={() => set({ ...NO_FILTERS, radius: 50_000 })} />
              ) : undefined
        }
        ListFooterComponent={
          places?.length ? (
            loading ? <ActivityIndicator color={colors.violet} accessibilityLabel="Loading more" />
              : error ? <Button title={`${error} Try again`} onPress={() => load(next ?? 0)} />
                : <Text style={[s.muted, { textAlign: "center" }]}>Map data © OpenStreetMap contributors</Text>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const SWITCHES: [keyof Filters, string][] = [
  ["open_now", "Open now"], ["reviewed", "Rated 4 or more"], ["veg", "Vegetarian food"], ["wheelchair", "Wheelchair access"], ["phone", "Has a phone number"],
];
const SORTS: [Filters["sort"], string][] = [["recommended", "Recommended"], ["nearest", "Nearest"], ["rating", "Top rated"]];

export function FilterScreen({ navigation, route }: NativeStackScreenProps<AppRoutes, "Filters">) {
  const { category, centre } = route.params;
  const [filters, setFilters] = useState(route.params.filters);
  const [total, setTotal] = useState<number>();
  const latest = useRef(0);

  useEffect(() => {
    const mine = ++latest.current;
    setTotal(undefined);
    const timer = setTimeout(() => {
      api<{ total: number }>(discoverQuery(centre, category, filters, 0, 1)).then((r) => { if (mine === latest.current) setTotal(r.total); }, () => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [filters, centre, category]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page}>
        <Header title="Filters" onBack={() => navigation.goBack()} />
        <Text accessibilityRole="header" style={s.heading}>Distance</Text>
        <View style={s.row}>
          {[2, 5, 10, 20, 50].map((d) => <Button key={d} title={`${d} km`} selected={filters.radius === d * 1000} onPress={() => setFilters({ ...filters, radius: d * 1000 })} />)}
        </View>
        <Text accessibilityRole="header" style={s.heading}>Order</Text>
        <View style={s.row}>
          {SORTS.map(([value, label]) => <Button key={value} title={label} selected={filters.sort === value} onPress={() => setFilters({ ...filters, sort: value })} />)}
        </View>
        {SWITCHES.map(([key, label]) => (
          <View key={key} style={l.switchRow}>
            <Text style={[s.text, { flex: 1 }]}>{label}</Text>
            <Switch accessibilityLabel={label} value={Boolean(filters[key])} onValueChange={(on) => setFilters({ ...filters, [key]: on })}
              trackColor={{ true: colors.violet, false: "#8f8ab0" }} thumbColor="#ffffff" />
          </View>
        ))}
        <Button primary title={total === undefined ? "Show places" : `Show ${total} place${total === 1 ? "" : "s"}`}
          onPress={() => navigation.popTo("List", { category, centre, filters })} />
        <Button link title="Clear" onPress={() => setFilters(NO_FILTERS)} />
      </ScrollView>
    </SafeAreaView>
  );
}

const l = StyleSheet.create({
  card: { height: CARD, borderRadius: 24, overflow: "hidden", padding: 16, backgroundColor: colors.ink },
  blank: { ...StyleSheet.absoluteFill, backgroundColor: colors.violet, alignItems: "center", justifyContent: "center" },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(29,22,80,0.35)" },
  badge: { alignSelf: "flex-end", backgroundColor: colors.yellow, color: colors.ink, fontFamily: font.bold, fontSize: 15, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  name: { color: "#fff", fontFamily: font.heavy, fontSize: 22 },
  sub: { color: "#fff", fontFamily: font.medium, fontSize: 14 },
  skeleton: { height: CARD, borderRadius: 24, backgroundColor: colors.card },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, borderBottomWidth: 1, borderColor: colors.line },
});

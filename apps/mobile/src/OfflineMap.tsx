// The map, and saving an area of it to the phone so it works without a connection.
// Needs a build of the app: the map library is native code, which Expo Go does not carry.
import { Camera, Map, Marker, OfflineManager, type MapRef } from "@maplibre/maplibre-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, ScrollView, Text, View } from "react-native";
import { api, cached } from "./api";
import { dropPlaces, keepPlaces, savedPlaces } from "./outbox";
import { Button, colors, Field, s, useAction } from "./ui";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const PANAJI: [number, number] = [73.8278, 15.4909];

type Stop = { id: string; name: string; lat: number; lng: number };
type Area = { id: string; name: string; percentage: number; bytes: number };
type Saved = { id: string; name: string; kind: string; lat: number; lng: number; phone: string | null; hours: string | null };

// what is worth having with no signal. The first four are the Emergency list.
const KINDS = ["hospital", "pharmacy", "petrol", "atm", "attraction", "restaurant", "stay", "viewpoint"];
const URGENT = KINDS.slice(0, 4);

/** Kilometres, near enough for sorting what is around you. */
const km = (a: { lat: number; lng: number }, [lng, lat]: [number, number]) => Math.hypot(a.lat - lat, (a.lng - lng) * Math.cos((lat * Math.PI) / 180)) * 111.2;

export function OfflineMap({ tripId }: { tripId?: string }) {
  const map = useRef<MapRef>(null);
  const [stops, setStops] = useState<Stop[]>();
  const [areas, setAreas] = useState<Area[]>([]);
  const { busy, message, setMessage, run } = useAction();
  const [places, setPlaces] = useState<Saved[]>([]);
  const [query, setQuery] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [centre, setCentre] = useState<[number, number]>(PANAJI);

  const list = useCallback(async () => {
    const packs = await OfflineManager.getPacks();
    setAreas(await Promise.all(packs.map(async (p) => {
      const status = await p.status();
      return { id: p.id, name: String(p.metadata.name ?? "Saved area"), percentage: status.percentage, bytes: status.completedResourceSize };
    })));
  }, []);

  useEffect(() => {
    run(async () => {
      await list();
      setPlaces(await savedPlaces<Saved>());
      try {
        setStops(tripId ? (await cached<{ items: Stop[] }>(`/trips/${tripId}`)).data.items : []);
      } catch (e) {
        setStops([]); // the map and saved areas still work without the trip's stops
        throw e;
      }
    });
  }, [tripId, list]);

  const save = () => run(async () => {
    if (!map.current) return;
    // below this zoom the area is so large that the download would run to gigabytes
    if ((await map.current.getZoom()) < 10) throw new Error("Zoom in to a town or district first");
    const bounds = await map.current.getBounds();
    const [west, south, east, north] = bounds;
    const middle: [number, number] = [(west + east) / 2, (south + north) / 2];
    const radius = Math.round(Math.min(50_000, Math.max(1_000, km({ lat: north, lng: east }, middle) * 1000)));
    const found = new globalThis.Map(places.map((p) => [p.id, p]));
    for (const kind of KINDS) {
      const got = await api<{ places: Omit<Saved, "kind">[] }>(`/discover?lat=${middle[1]}&lng=${middle[0]}&radius=${radius}&category=${kind}&sort=nearest&limit=50`);
      for (const p of got.places) found.set(p.id, { id: p.id, name: p.name, kind, lat: p.lat, lng: p.lng, phone: p.phone, hours: p.hours });
    }
    await keepPlaces([...found.values()]);
    setPlaces([...found.values()]);
    await OfflineManager.createPack(
      { mapStyle: STYLE, bounds, minZoom: 10, maxZoom: 14, metadata: { name: `Area saved ${new Date().toLocaleString("en-IN")}` } },
      (_pack, status) => {
        setMessage(status.state === "complete" ? "Saved. This area now works offline." : `Saving ${Math.round(status.percentage)}%`);
        if (status.state === "complete") void list();
      },
      (_pack, error) => setMessage(`Could not save: ${error.message}`),
    );
    await list();
  });

  const remove = (area: Area) =>
    Alert.alert("Remove this area?", area.name, [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => run(async () => {
        await OfflineManager.deletePack(area.id);
        if (areas.length === 1) { dropPlaces(); setPlaces([]); } // the last area takes its places with it
        await list();
      }) },
    ]);

  const first = stops?.[0];
  const wanted = query.trim().toLowerCase();
  const shown = urgent || wanted
    ? places.filter((p) => (!urgent || URGENT.includes(p.kind)) && p.name.toLowerCase().includes(wanted)).sort((a, b) => km(a, centre) - km(b, centre)).slice(0, 15)
    : [];
  const look = async () => {
    const at = await map.current?.getCenter().catch(() => undefined);
    if (at) setCentre(at);
  };
  return (
    <View style={{ flex: 1 }}>
      {stops ? (
        <Map ref={map} mapStyle={STYLE} style={{ flex: 1 }} onRegionDidChange={() => void look()}>
          <Camera initialViewState={{ center: first ? [first.lng, first.lat] : PANAJI, zoom: 12 }} />
          {stops.map((stop, i) => (
            <Marker key={stop.id} id={stop.id} lngLat={[stop.lng, stop.lat]}>
              <View accessibilityLabel={stop.name} style={{ backgroundColor: colors.accent, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={s.onFill}>{i + 1}</Text>
              </View>
            </Marker>
          ))}
        </Map>
      ) : <View style={{ flex: 1 }} />}
      <ScrollView style={{ maxHeight: 300 }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Button title="Save this area for offline" primary disabled={busy} onPress={save} />
        <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>
        {places.length ? (
          <>
            <Field label="Search saved places (works offline)" value={query} onChangeText={setQuery} maxLength={60} />
            <Button title="Emergency: hospital, pharmacy, fuel, cash" selected={urgent} onPress={() => setUrgent((on) => !on)} />
          </>
        ) : null}
        {(urgent || wanted) && !shown.length ? <Text style={s.muted}>Nothing saved matches</Text> : null}
        {shown.map((p) => (
          <View key={p.id} style={s.row}>
            <Text style={[s.text, { flex: 1 }]}>{p.name}: {p.kind}, {km(p, centre).toFixed(1)} km{p.hours ? `, ${p.hours}` : ""}</Text>
            {p.phone ? <Button title="Call" label={`Call ${p.name}`} onPress={() => void Linking.openURL(`tel:${p.phone!.replace(/[^\d+]/g, "")}`).catch(() => setMessage(`Dial ${p.phone}`))} /> : null}
          </View>
        ))}
        {areas.map((a) => (
          <View key={a.id} style={s.row}>
            <Text style={[s.text, { flex: 1 }]}>{a.name}: {Math.round(a.percentage)}%, {(a.bytes / 1_048_576).toFixed(1)} MB</Text>
            <Button title="Remove" label={`Remove ${a.name}`} disabled={busy} onPress={() => remove(a)} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

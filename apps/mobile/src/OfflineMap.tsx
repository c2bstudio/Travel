// The map, and saving an area of it to the phone so it works without a connection.
// Needs a build of the app: the map library is native code, which Expo Go does not carry.
import { Camera, Map, Marker, OfflineManager, type MapRef } from "@maplibre/maplibre-react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { ask } from "./Dialog";
import { api, flush, notSaved, readSealed } from "./api";
import { metres, type Saved } from "./Emergency";
import { dropPlaces, keepPlaces, savedPlaces, waiting, seenRefusals } from "./outbox";
import type { AppRoutes } from "./places";
import { Button, colors, Field, Row, s, useAction } from "./ui";

const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const PANAJI: [number, number] = [73.8278, 15.4909];

type Stop = { id: string; name: string; lat: number; lng: number };
type Area = { id: string; name: string; percentage: number; bytes: number };

// what is worth having with no signal
const KINDS = ["hospital", "pharmacy", "petrol", "atm", "attraction", "restaurant", "stay", "viewpoint"];
const at = ([lng, lat]: [number, number]) => ({ lat, lng });

export const areaCount = async () => (await OfflineManager.getPacks()).length;

export function OfflineMap({ tripId }: { tripId?: string }) {
  const map = useRef<MapRef>(null);
  const [stops, setStops] = useState<Stop[]>();
  const [areas, setAreas] = useState<Area[]>([]);
  const { busy, message, setMessage, run } = useAction();
  const [places, setPlaces] = useState<Saved[]>([]);
  const [query, setQuery] = useState("");
  const [unsent, setUnsent] = useState(0);
  const navigation = useNavigation<NativeStackNavigationProp<AppRoutes>>();
  const [centre, setCentre] = useState<[number, number]>(PANAJI);

  const list = useCallback(async () => {
    const packs = await OfflineManager.getPacks();
    setAreas(await Promise.all(packs.map(async (p) => {
      const status = await p.status();
      return { id: p.id, name: String(p.metadata.name ?? "Saved area"), percentage: status.percentage, bytes: status.completedResourceSize };
    })));
  }, []);

  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // a download started before this screen opened reports to nobody here, so ask while one is unfinished
  useEffect(() => {
    if (!areas.some((a) => a.percentage < 100)) return;
    const next = setTimeout(() => void list().catch(() => setAreas((same) => [...same])), 2000); // a failed look is tried again
    return () => clearTimeout(next);
  }, [areas, list]);

  useEffect(() => {
    run(async () => {
      await list();
      setPlaces(await savedPlaces<Saved>());
      setUnsent((await waiting()).length);
      try {
        setStops(tripId ? (await readSealed<{ items: Stop[] }>(`/trips/${tripId}/view`)).data.items : []);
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
    const radius = Math.round(Math.min(50_000, Math.max(1_000, metres({ lat: north, lng: east }, at(middle)))));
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
    ask("Remove this area?", area.name, [
      { text: "Keep", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => run(async () => {
        await OfflineManager.deletePack(area.id);
        if (areas.length === 1) { dropPlaces(); setPlaces([]); } // the last area takes its places with it
        await list();
      }) },
    ]);

  const first = stops?.[0];
  const wanted = query.trim().toLowerCase();
  const shown = wanted ? places.filter((p) => p.name.toLowerCase().includes(wanted)).sort((a, b) => metres(a, at(centre)) - metres(b, at(centre))).slice(0, 15) : [];
  const sendNow = () => run(async () => {
    const refused = await flush();
    const left = (await waiting()).length;
    setUnsent(left);
    setMessage(notSaved(refused) || (left ? "Still no connection. They are kept on this phone." : "Sent."));
    // not while another screen covers this one: the message has not been seen yet
    if (refused.length && alive.current && navigation.isFocused()) await seenRefusals(refused.length);
  });
  const resume = (area: Area) => run(async () => { await (await OfflineManager.getPack(area.id)).resume(); await list(); });
  const look = async () => {
    const middle = await map.current?.getCenter().catch(() => undefined);
    if (middle) setCentre(middle);
  };
  return (
    <View style={{ flex: 1 }}>
      {stops ? (
        <Map ref={map} mapStyle={STYLE} style={{ flex: 1 }} onRegionDidChange={() => void look()}>
          <Camera initialViewState={{ center: first ? [first.lng, first.lat] : PANAJI, zoom: 12 }} />
          {stops.map((stop, i) => (
            <Marker key={stop.id} id={stop.id} lngLat={[stop.lng, stop.lat]}>
              <View accessibilityLabel={stop.name} style={{ backgroundColor: colors.violet, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}>
                <Text style={s.onFill}>{i + 1}</Text>
              </View>
            </Marker>
          ))}
        </Map>
      ) : <View style={{ flex: 1 }} />}
      <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        {unsent ? <Row icon="send" tone={colors.yellow} title={`${unsent} ${unsent === 1 ? "bill" : "bills"} waiting to send`} action="Send now" onPress={sendNow} /> : null}
        <Row icon="siren" tone={colors.pink} title="Emergency" sub="112, hospital, fuel, cash" onPress={() => navigation.navigate("Emergency")} />
        <Button title="Save the area on screen" icon="download" primary disabled={busy} onPress={save} />
        <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>
        <Text accessibilityRole="header" style={s.heading}>Saved areas</Text>
        {areas.length ? null : <Text style={s.muted}>None yet. Move the map to where you are going and save it.</Text>}
        {areas.map((a) => (
          <View key={a.id} style={{ gap: 8 }}>
            <Row icon="map" tone={colors.tangerine} title={a.name} sub={a.percentage < 100 ? `Unfinished, ${Math.round(a.percentage)}%` : `${(a.bytes / 1_048_576).toFixed(1)} MB`} />
            <View style={s.row}>
              {a.percentage < 100 ? <Button title="Resume" small label={`Resume ${a.name}`} disabled={busy} onPress={() => resume(a)} /> : null}
              <Button title="Remove" icon="trash-2" small label={`Remove ${a.name}`} disabled={busy} onPress={() => remove(a)} />
            </View>
          </View>
        ))}
        {places.length ? <Field label="Search saved places (works offline)" value={query} onChangeText={setQuery} maxLength={60} /> : null}
        {wanted && !shown.length ? <Text style={s.muted}>Nothing saved matches</Text> : null}
        {shown.map((p) => (
          <Row key={p.id} icon="map-pin" title={p.name} sub={`${p.kind}, ${(metres(p, at(centre)) / 1000).toFixed(1)} km${p.hours ? `, ${p.hours}` : ""}`}
            action={p.phone ? "Call" : undefined}
            onPress={p.phone ? () => void Linking.openURL(`tel:${p.phone!.replace(/[^\d+]/g, "")}`).catch(() => setMessage(`Dial ${p.phone}`)) : undefined} />
        ))}
      </ScrollView>
    </View>
  );
}

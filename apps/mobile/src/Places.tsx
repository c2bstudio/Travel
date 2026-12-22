import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { api } from "./api";
import { Button, Field, s, Section, useAction } from "./ui";

type Place = { id: string; name: string; why: string };

// shortcut: searches around Panaji. Use the phone's location once the map screen exists.
const HERE = { lat: 15.4909, lng: 73.8278 };

const CATEGORIES = [
  ["attraction", "Attractions"], ["restaurant", "Food"], ["stay", "Stays"], ["viewpoint", "Views"],
  ["petrol", "Petrol"], ["hospital", "Hospitals"], ["pharmacy", "Pharmacy"], ["atm", "ATMs"],
] as const;

export function Places({ tripId }: { tripId?: string }) {
  const [category, setCategory] = useState<string>("attraction");
  const [q, setQ] = useState("");
  const [places, setPlaces] = useState<Place[]>();
  const { busy, message, setMessage, run } = useAction();

  const search = (chosen: string) => run(async () => {
    setCategory(chosen);
    setPlaces(undefined);
    const query = new URLSearchParams({ lat: String(HERE.lat), lng: String(HERE.lng), category: chosen, q: q.trim() });
    setPlaces((await api<{ places: Place[] }>(`/discover?${query.toString()}`)).places);
  });

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Section title="Places around Panaji">
        <Field label="Name contains" value={q} onChangeText={setQ} />
        <View style={s.row}>
          {CATEGORIES.map(([value, label]) => <Button key={value} title={label} selected={value === category} disabled={busy} onPress={() => search(value)} />)}
        </View>
        <Button title="Search" primary disabled={busy} onPress={() => search(category)} />
        <Text accessibilityLiveRegion="polite" style={s.message}>{busy ? "Searching…" : message}</Text>
      </Section>
      {places?.length === 0 ? <Text style={s.muted}>Nothing found nearby</Text> : null}
      {places?.map((p) => (
        <Section key={p.id} title={p.name}>
          <Text style={s.muted}>{p.why}</Text>
          {tripId ? (
            <Button title="Add to trip" label={`Add ${p.name} to trip`} disabled={busy} onPress={() => run(async () => {
              await api(`/trips/${tripId}/items`, "POST", { placeId: p.id, day: 0 });
              setMessage(`Added ${p.name}`);
            })} />
          ) : null}
        </Section>
      ))}
      <Text style={s.muted}>Map data © OpenStreetMap contributors</Text>
    </ScrollView>
  );
}

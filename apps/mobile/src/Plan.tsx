// The day plan [15]: stops in order for each day, and the whole day handed to Google Maps.
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Image } from "expo-image";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { ask } from "./Dialog";
import { addDays, dayCount, dayName, dayRoute } from "@trailmate/shared";
import { api } from "./api";
import { remember } from "./outbox";
import { CATEGORIES, open, PANAJI, usePhoto, type AppRoutes } from "./places";
import { useTrip, type Stop } from "./trip-data";
import { Page } from "./TripGate";
import { Button, colors, Field, font, Icon, Press, s, useAction } from "./ui";

function Thumb({ stop }: { stop: Stop }) {
  const photo = usePhoto(stop.placeId);
  return photo ? <Image source={{ uri: photo.src }} recyclingKey={stop.placeId} style={p.thumb} contentFit="cover" accessible={false} />
    : <View style={[p.thumb, p.blank]}><Icon name={CATEGORIES[stop.category]?.icon ?? "map-pin"} /></View>;
}

export function Plan({ navigation, route }: NativeStackScreenProps<AppRoutes, "Plan">) {
  const { id } = route.params;
  const { data, error, reload } = useTrip(id);
  const [day, setDay] = useState(0);
  const [chosen, setChosen] = useState<string>();
  const [time, setTime] = useState("");
  const { busy, message, run } = useAction();
  const trip = data?.trip;
  const days = trip ? dayCount(trip.trip.startsOn, trip.trip.endsOn, trip.items.map((i) => i.day ?? 0)) : 1;
  // the last day goes when its only stop moves away
  if (trip && day >= days) { setDay(days - 1); setChosen(undefined); }
  const stops = trip?.items.filter((i) => (i.day ?? 0) === day) ?? [];
  const route_ = dayRoute(stops);
  const label = (n: number) => (trip?.trip.startsOn ? dayName(addDays(trip.trip.startsOn, n)) : `Day ${n + 1}`);

  const change = (stop: Stop, body: object) => void run(async () => { await api(`/trips/${id}/items/${stop.id}`, "PATCH", body); await reload(); });
  const saveTime = (stop: Stop) => void run(async () => {
    const typed = /^(\d{1,2}):?(\d{2})$/.exec(time.trim());
    const value = typed ? `${typed[1]!.padStart(2, "0")}:${typed[2]}` : time.trim() ? "" : null;
    if (value !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new Error("Write the time like 09:30 or 15:00");
    await api(`/trips/${id}/items/${stop.id}`, "PATCH", { time: value });
    setTime(value ?? ""); // show it as stored, so "Save time" goes off
    await reload();
  });
  const remove = (stop: Stop) => ask(`Remove ${stop.name}?`, "It leaves the plan. The place itself stays.", [
    { text: "Keep", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void run(async () => { await api(`/trips/${id}/items/${stop.id}`, "DELETE"); await reload(); }) },
  ]);

  return (
    <Page title={trip?.trip.name ?? "Day plan"} onBack={() => navigation.goBack()} loading={!trip} error={error} onRetry={() => void reload()}>
      {trip ? (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {Array.from({ length: days }, (_, n) => <Button key={n} title={label(n)} small selected={n === day} onPress={() => { setDay(n); setChosen(undefined); }} />)}
          </ScrollView>
          {error || message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message || error}</Text> : null}
          {stops.length === 0 ? <Text style={s.muted}>Nothing planned for this day yet.</Text> : null}
          {stops.map((stop, i) => (
            <View key={stop.id} style={p.stop}>
              <Press accessibilityLabel={`${i + 1}. ${stop.name}${stop.time ? `, ${stop.time}` : ""}. Change`} accessibilityState={{ selected: chosen === stop.id }}
                onPress={() => { if (busy) return; setChosen(chosen === stop.id ? undefined : stop.id); setTime(stop.time ?? ""); }} style={p.row}>
                <Thumb stop={stop} />
                <View style={{ flex: 1 }}>
                  <Text style={p.name} numberOfLines={1}>{stop.name}</Text>
                  <Text style={s.muted}>{stop.time ?? "No time set"}</Text>
                </View>
                <Text style={p.number}>{i + 1}</Text>
              </Press>
              {chosen === stop.id ? (
                <>
                  <Field label="Time, like 09:30" value={time} onChangeText={setTime} keyboardType="numbers-and-punctuation" maxLength={5} editable={!busy} />
                  <View style={s.row}>
                    <Button title="Save time" small disabled={busy || time === (stop.time ?? "")} onPress={() => saveTime(stop)} />
                    <Button title="Earlier" icon="arrow-up" small disabled={busy || i === 0} onPress={() => change(stop, { move: "up" })} />
                    <Button title="Later" icon="arrow-down" small disabled={busy || i === stops.length - 1} onPress={() => change(stop, { move: "down" })} />
                    {day > 0 ? <Button title={`To ${label(day - 1)}`} small disabled={busy} onPress={() => change(stop, { day: day - 1 })} /> : null}
                    <Button title={`To ${label(day + 1)}`} small disabled={busy} onPress={() => change(stop, { day: day + 1 })} />
                    <Button title="Details" small onPress={() => navigation.navigate("Place", { id: stop.placeId })} />
                    <Button title="Remove" icon="trash-2" small disabled={busy} onPress={() => remove(stop)} />
                  </View>
                </>
              ) : null}
            </View>
          ))}
          {route_ ? <Button title="Start the day" icon="navigation" primary onPress={() => open(route_)} /> : null}
          {stops.length > 10 ? <Text style={s.muted}>Google Maps takes the first 10 stops.</Text> : null}
          <Button title="Add a place" icon="plus" onPress={() => {
            // the place screen adds to this day of this trip
            const last = stops.at(-1);
            // saved before leaving, or the place screen could read the previous day
            void run(async () => {
              await remember("plan-day", { trip: id, day }); // not saved: stay, or the place would go to another day
              navigation.navigate("Search", { centre: last ? { lat: last.lat, lng: last.lng, label: last.name } : PANAJI });
            });
          }} />
        </>
      ) : null}
    </Page>
  );
}

const p = StyleSheet.create({
  stop: { backgroundColor: colors.card, borderRadius: 24, padding: 12, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  thumb: { width: 56, height: 56, borderRadius: 18 },
  blank: { backgroundColor: colors.mint, alignItems: "center", justifyContent: "center" },
  name: { color: colors.ink, fontFamily: font.bold, fontSize: 16 },
  number: { color: colors.ink, fontFamily: font.heavy, fontSize: 18, paddingHorizontal: 6 },
});

// Your trips with what you are owed [16], and starting or joining one [17].
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp, NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Crypto from "expo-crypto";
import { Image } from "expo-image";
import { useCallback, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { addDays, dateRange, dayName } from "@trailmate/shared";
import { api, flush, readSealed } from "./api";
import { tellRefused } from "./refused";
import type { AppRoutes } from "./places";
import { money } from "./trip-data";
import { Page } from "./TripGate";
import { Button, colors, Empty, Field, font, Press, s, Title, useAction } from "./ui";

// dates and net are missing from a copy saved by an earlier build
type Summary = { id: string; name: string; startsOn?: string | null; endsOn?: string | null; net?: number };

const PHOTOS = [
  require("../assets/photos/palolem.jpg"), require("../assets/photos/hampi.jpg"), require("../assets/photos/varkala.jpg"),
  require("../assets/photos/basilica.jpg"), require("../assets/photos/aguada.jpg"), require("../assets/photos/falls.jpg"),
] as number[];
/** The same trip always gets the same picture. */
const photoOf = (id: string) => PHOTOS[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % PHOTOS.length]!;

export function TripList({ myName, onOpen }: { myName: string; onOpen: (id: string) => void }) {
  const navigation = useNavigation<NativeStackNavigationProp<AppRoutes>>();
  const [trips, setTrips] = useState<Summary[]>();
  const [note, setNote] = useState("");
  const latest = useRef(0);

  const load = useCallback(async () => {
    const mine = ++latest.current;
    setNote("");
    try {
      await flush();
      const got = await readSealed<{ trips: Summary[] }>("/trips/view");
      if (mine !== latest.current) return;
      setTrips(got.data.trips);
      setNote(got.offline ? "No connection. Showing your saved trips." : "");
      void tellRefused();
    } catch (e) {
      if (mine === latest.current) setNote(e instanceof Error ? e.message : "Something went wrong");
    }
  }, []);
  // leaving makes a load under way worthless, so it cannot mark as seen what was never on the screen
  useFocusEffect(useCallback(() => { void load(); return () => { latest.current++; }; }, [load]));

  return (
    <ScrollView contentContainerStyle={s.page}>
      <Title>Your trips</Title>
      {note ? <Text accessibilityLiveRegion="polite" style={s.message}>{note}</Text> : null}
      {note ? <Button title="Try again" small onPress={() => void load()} /> : null}
      {trips === undefined && !note ? <><View style={t.ghost} /><View style={t.ghost} /></> : null}
      {trips?.length === 0 ? <Empty icon="briefcase" text="No trips yet. Start one, or join a friend's with their code." /> : null}
      {trips?.map((trip) => {
        const net = trip.net;
        const owed = net === undefined ? "Connect to see sums" : net > 0 ? `You get ${money(net)}` : net < 0 ? `You owe ${money(-net)}` : "Net zero";
        const dates = dateRange(trip.startsOn ?? null, trip.endsOn ?? null);
        return (
          <Press key={trip.id} accessibilityLabel={`${trip.name}, ${dates || "no dates"}, ${owed}`} onPress={() => onOpen(trip.id)} style={t.card}>
            <Image source={photoOf(trip.id)} style={StyleSheet.absoluteFill} contentFit="cover" accessible={false} />
            <View style={t.shade} />
            <Text style={[t.pill, (net ?? 0) < 0 && { backgroundColor: colors.mint, color: colors.ink }, !net && { backgroundColor: "#fff", color: colors.ink }]}>{owed}</Text>
            <View style={{ marginTop: "auto" }}>
              <Text style={t.name} numberOfLines={1}>{trip.name}</Text>
              {dates ? <Text style={t.dates}>{dates}</Text> : null}
            </View>
          </Press>
        );
      })}
      <Button title="Start or join a trip" icon="plus" primary onPress={() => navigation.navigate("NewTrip", { name: myName })} />
    </ScrollView>
  );
}

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

/** A start day and a number of days, for a new trip and for one already made (that one may start in the past). */
export function DatePicker({ from, length, onFrom, onLength, unsure }: { from?: string; length: number; onFrom: (date?: string) => void; onLength: (days: number) => void; unsure?: boolean }) {
  const [first] = useState(today);
  const [back, setBack] = useState(0); // days asked for before the list's first
  // a saved start before today, or past the usual three months, is part of the list from the start
  const [saved] = useState(from && (from < first || from > addDays(first, 89)) ? from : first);
  const start = addDays(saved, -back);
  const [more, setMore] = useState(0); // days asked for after the list's last
  // a start far ahead opens the list there, so the days in between are not all drawn
  const count = 90 + more + (saved > first ? back : (Date.parse(first) - Date.parse(start)) / 86_400_000);
  const row = { gap: 8 };
  return (
    <>
      <Text style={s.muted}>Starts</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={row}>
        {unsure ? <Button title="Not sure" small selected={!from} onPress={() => onFrom(undefined)} /> : null}
        {unsure ? null : <Button title="Earlier" label="Show earlier dates" small onPress={() => setBack((n) => n + 14)} />}
        {Array.from({ length: count }, (_, i) => addDays(start, i)).map((date) => (
          <Button key={date} title={dayName(date)} label={dateRange(date, date)} small selected={from === date} onPress={() => onFrom(date)} />
        ))}
        <Button title="Later" label="Show later dates" small onPress={() => setMore((n) => n + 90)} />
      </ScrollView>
      {from ? (
        <>
          <Text style={s.muted}>{`${length} ${length === 1 ? "day" : "days"}, ${dateRange(from, addDays(from, length - 1))}`}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={row}>
            {Array.from({ length: 14 }, (_, i) => i + 1).map((n) => <Button key={n} title={String(n)} label={`${n} days`} small selected={length === n} onPress={() => onLength(n)} />)}
          </ScrollView>
        </>
      ) : null}
    </>
  );
}

export function NewTrip({ navigation, route }: NativeStackScreenProps<AppRoutes, "NewTrip">) {
  const myName = route.params?.name ?? "";
  const [join, setJoin] = useState(false);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [from, setFrom] = useState<string>();
  const [length, setLength] = useState(3);
  const id = useRef(Crypto.randomUUID());
  const { busy, message, run } = useAction();
  const opened = (tripId: string) => navigation.replace("Trip", { id: tripId });

  return (
    <Page title="New trip" onBack={() => navigation.goBack()} loading={false} error="" onRetry={() => {}}>
      <View style={s.row}>
        <Button title="Start a trip" small selected={!join} onPress={() => setJoin(false)} />
        <Button title="Join with a code" small selected={join} onPress={() => setJoin(true)} />
      </View>
      {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
      {join ? (
        <>
          <Field label="Invite code" value={code} onChangeText={setCode} autoCorrect={false} editable={!busy} />
          <Button title="Join trip" primary disabled={busy || !code.trim()} onPress={() => void run(async () => {
            opened((await api<{ id: string }>("/join", "POST", { token: code.trim(), displayName: myName })).id);
          })} />
        </>
      ) : (
        <>
          <Image source={photoOf(id.current)} style={t.hero} contentFit="cover" accessible={false} />
          <Field label="Trip name" value={name} onChangeText={setName} autoCapitalize="sentences" maxLength={120} editable={!busy} />
          <DatePicker from={from} length={length} onFrom={setFrom} onLength={setLength} unsure />
          <Button title="Create trip" primary disabled={busy || !name.trim()} onPress={() => void run(async () => {
            const dates = from ? { startsOn: from, endsOn: addDays(from, length - 1) } : {};
            opened((await api<{ id: string }>("/trips", "POST", { name: name.trim(), displayName: myName, ...dates })).id);
          })} />
        </>
      )}
    </Page>
  );
}

const t = StyleSheet.create({
  card: { height: 190, borderRadius: 28, overflow: "hidden", padding: 16, backgroundColor: colors.violet },
  ghost: { height: 190, borderRadius: 28, backgroundColor: colors.card },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(29,22,80,0.38)" },
  pill: { alignSelf: "flex-end", backgroundColor: colors.tangerine, color: "#fff", fontFamily: font.bold, fontSize: 14, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, overflow: "hidden" },
  name: { color: "#fff", fontFamily: font.heavy, fontSize: 24 },
  dates: { color: "#fff", fontFamily: font.medium, fontSize: 14 },
  hero: { height: 160, borderRadius: 24 },
});

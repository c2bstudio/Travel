// One trip [19]: where you stand, the bills, and the ways on to plan, people and settling up.
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { addDays, dateRange } from "@trailmate/shared";
import { ask } from "./Dialog";
import { DatePicker } from "./Trips";
import { api } from "./api";
import type { AppRoutes } from "./places";
import { money, nameOf, useTrip, type Expense } from "./trip-data";
import { Page } from "./TripGate";
import { Button, colors, font, Icon, Press, s, useAction } from "./ui";

const TONES = [colors.tangerine, colors.mint, colors.yellow, colors.pink];

export function Trip({ navigation, route }: NativeStackScreenProps<AppRoutes, "Trip">) {
  const { id } = route.params;
  const { data, error, reload } = useTrip(id);
  const { busy, message, run } = useAction();
  const trip = data?.trip;
  const mine = trip ? trip.balances[trip.me] ?? 0 : 0;
  const owner = trip?.members.find((m) => m.id === trip.me)?.role === "owner";
  const dates = trip ? dateRange(trip.trip.startsOn, trip.trip.endsOn) : "";
  const [picking, setPicking] = useState(false);
  const [from, setFrom] = useState<string>();
  const [length, setLength] = useState(3);

  const pickDates = () => {
    const { startsOn, endsOn } = trip!.trip;
    setFrom(startsOn ?? undefined);
    if (startsOn && endsOn) setLength((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000 + 1);
    setPicking(!picking);
  };
  const saveDates = () => void run(async () => {
    await api(`/trips/${id}`, "PATCH", { startsOn: from, endsOn: addDays(from!, length - 1) });
    setPicking(false);
    await reload();
  });

  const open = (x: Expense) => {
    if (!trip) return;
    const shares = Object.entries(x.shares ?? {}).map(([member, share]) => `${nameOf(trip, member)}: ${money(share)}`).join("\n");
    ask(x.title, `${money(x.amount)}, paid by ${nameOf(trip, x.paidBy)}${x.voided ? " (voided)" : ""}\n\n${shares}`, x.voided ? [{ text: "Close" }] : [
      { text: "Close", style: "cancel" },
      { text: "Void this bill", style: "destructive", onPress: () => ask("Void this bill?", `"${x.title}" stays in the list, crossed out.`, [
        { text: "Keep", style: "cancel" },
        { text: "Void", style: "destructive", onPress: () => void run(async () => { await api(`/trips/${id}/expenses/${x.id}/void`, "POST", {}); await reload(); }) },
      ]) },
    ]);
  };

  return (
    <Page title={trip?.trip.name ?? "Trip"} onBack={() => navigation.goBack()} loading={!trip} error={error} onRetry={() => void reload()}>
      {trip && data ? (
        <>
          {error || message ? <Text accessibilityLiveRegion="polite" style={s.message}>{error || message}</Text> : null}
          {data.offline ? <Text style={s.message}>No connection. This is the last copy; new bills are sent the next time this trip connects.</Text> : null}
          {data.offline || data.queued.length ? <Button title="Try to connect" small onPress={() => void reload()} /> : null}

          <View style={t.hero}>
            <Text style={t.heroLabel}>{mine > 0 ? "You get back" : mine < 0 ? "You owe" : "You are"}</Text>
            <Text style={t.heroAmount} adjustsFontSizeToFit numberOfLines={1}>{mine !== 0 ? money(Math.abs(mine)) : trip.transfers.some((x) => x.from === trip.me || x.to === trip.me) ? "Net zero" : "All even"}</Text>
            <Button title="Settle up" small onPress={() => navigation.navigate("Settle", { id })} />
          </View>
          {dates ? <Text style={s.muted}>{dates}</Text> : null}
          {owner && !data.offline ? <Button title={dates ? "Change dates" : "Add dates"} icon="calendar-days" small onPress={pickDates} /> : null}
          {picking ? (
            <View style={s.section}>
              <DatePicker from={from} length={length} onFrom={setFrom} onLength={setLength} />
              <Button title="Save dates" primary disabled={busy || !from} onPress={saveDates} />
            </View>
          ) : null}
          <Button title="Add a bill" icon="plus" primary onPress={() => navigation.navigate("AddBill", { id })} />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}><Button title="Day plan" icon="calendar-days" small onPress={() => navigation.navigate("Plan", { id })} /></View>
            <View style={{ flex: 1 }}><Button title={`People (${trip.members.length})`} icon="users" small onPress={() => navigation.navigate("Members", { id })} /></View>
          </View>

          {data.queued.length ? (
            <View style={s.section}>
              <Text accessibilityRole="header" style={s.heading}>Waiting to be sent</Text>
              {data.queued.map((q) => <Text key={JSON.stringify(q.data)} style={s.text}>{q.label}</Text>)}
            </View>
          ) : null}

          {trip.expenses.length === 0 ? <Text style={s.muted}>No bills yet. Add the first one.</Text> : null}
          <View style={t.grid}>
            {trip.expenses.map((x, i) => (
              <View key={x.id} style={t.cell}><Press disabled={busy} accessibilityLabel={`${x.title}, ${money(x.amount)}, paid by ${nameOf(trip, x.paidBy)}${x.voided ? ", voided" : ""}`}
                onPress={() => open(x)} style={[t.tile, { backgroundColor: x.voided ? colors.card : TONES[i % TONES.length] }]}>
                <Icon name="wallet" />
                <View>
                  <Text style={[t.amount, x.voided && s.struck]} adjustsFontSizeToFit numberOfLines={1}>{money(x.amount)}</Text>
                  <Text style={[t.title, x.voided && s.struck]} numberOfLines={1}>{x.title}</Text>
                  <Text style={s.muted} numberOfLines={1}>{x.voided ? "Voided" : `${nameOf(trip, x.paidBy)} paid`}</Text>
                </View>
              </Press></View>
            ))}
          </View>

          {trip.payments.length ? (
            <View style={s.section}>
              <Text accessibilityRole="header" style={s.heading}>Paid back</Text>
              {trip.payments.map((p) => <Text key={p.id} style={s.text}>{`${nameOf(trip, p.from)} to ${nameOf(trip, p.to)}: ${money(p.amount)}`}</Text>)}
            </View>
          ) : null}
        </>
      ) : null}
    </Page>
  );
}

const t = StyleSheet.create({
  hero: { backgroundColor: colors.violet, borderRadius: 28, padding: 20, gap: 8, alignItems: "flex-start" },
  heroLabel: { color: "#fff", fontFamily: font.medium, fontSize: 15 },
  heroAmount: { color: "#fff", fontFamily: font.heavy, fontSize: 46, alignSelf: "stretch" },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 12 },
  cell: { width: "48%" },
  tile: { minHeight: 150, borderRadius: 26, padding: 16, justifyContent: "space-between", gap: 12 },
  amount: { color: colors.ink, fontFamily: font.heavy, fontSize: 26 },
  title: { color: colors.ink, fontFamily: font.bold, fontSize: 15 },
});

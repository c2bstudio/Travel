// Settling up [22]. Money moves in a UPI app; here it is only asked for and recorded.
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import * as Crypto from "expo-crypto";
import { Linking, Share, Text, View } from "react-native";
import { ask } from "./Dialog";
import { paymentSeed, tally, upiLink, uuidFrom } from "@trailmate/shared";
import { api } from "./api";
import type { AppRoutes } from "./places";
import { money, nameOf, useTrip, type TripView } from "./trip-data";
import { Page } from "./TripGate";
import { Button, s, useAction } from "./ui";

export function Settle({ navigation, route }: NativeStackScreenProps<AppRoutes, "Settle">) {
  const { id } = route.params;
  const { data, error, reload } = useTrip(id);
  const { busy, message, setMessage, run } = useAction();
  const trip = data?.trip;
  // a copy saved by an earlier version has sums that moved debts between people: nothing is offered from it
  const old = trip !== undefined && !trip.breakdown;

  const markPaid = (t: TripView["transfers"][number], words: string) =>
    ask("Record as paid?", `${words}. Do this only once the money has arrived.`, [
      { text: "Not yet", style: "cancel" },
      { text: "Paid", onPress: () => void run(async () => {
        // the id comes from what is on screen, so a retry, a reopened screen or a second phone records it once
        // named by the server from every payment, not only the newest 100 listed
        const same = trip?.lastPaid?.[`${t.from}:${t.to}:${t.amount}`];
        const seen = paymentSeed(id, t, same);
        const paymentId = uuidFrom(await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, seen));
        await api(`/trips/${id}/settlements`, "POST", { id: paymentId, ...t });
        await reload();
      }) },
    ]);

  return (
    <Page title="Settle up" onBack={() => navigation.goBack()} loading={!trip} error={error} onRetry={() => void reload()}>
      {trip && data ? (
        <>
          {data.offline ? <Text style={s.message}>No connection. These sums are from the last copy. Connect to record a payment.</Text> : null}
          {data.queued.length ? <Text style={s.message}>{`Not counted yet, waiting to be sent: ${data.queued.map((q) => q.label).join(", ")}`}</Text> : null}
          {data.offline || data.queued.length ? <Button title="Try to connect" small onPress={() => void reload()} /> : null}
          <Text accessibilityRole="header" style={s.title}>
            {old ? "Connect to see who pays whom" : trip.transfers.length === 0 ? "Everyone is even" : `${money(trip.transfers.reduce((sum, t) => sum + t.amount, 0))} still to pay`}
          </Text>
          {error || message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message || error}</Text> : null}
          {(old ? [] : trip.transfers).map((t) => {
            const to = trip.members.find((m) => m.id === t.to);
            const words = `${nameOf(trip, t.from)} ${t.from === trip.me ? "pay" : "pays"} ${t.to === trip.me ? "you" : nameOf(trip, t.to)} ${money(t.amount)}`;
            const link = t.from === trip.me && to?.upi ? upiLink(to.upi, to.name, t.amount) : null;
            const involved = t.from === trip.me || t.to === trip.me;
            const owner = trip.members.find((m) => m.id === trip.me)?.role === "owner";
            return (
              <View key={`${t.from}:${t.to}`} style={s.section}>
                <Text style={s.heading}>{words}</Text>
                {trip.breakdown?.[`${t.from}:${t.to}`]?.map((l, n) => <Text key={`${l.id}:${n}`} style={s.muted}>{`${l.title}: ${l.amount < 0 ? "less " : ""}${money(Math.abs(l.amount))}`}</Text>)}
                <Text style={s.muted}>{to?.upi ? `To ${to.upi}` : t.to === trip.me ? "Add your UPI id under People" : `${to?.name ?? "They"} has not added a UPI id`}</Text>
                {link ? <Button title="Pay with a UPI app" primary onPress={() => void Linking.openURL(link).catch(() => setMessage("No UPI app was found on this phone"))} /> : null}
                {t.to === trip.me ? <Button title="Send a request" primary onPress={() => void Share.share({ message: `${trip.trip.name}: please pay me ${money(t.amount)}.${to?.upi ? ` My UPI id is ${to.upi}.` : ""}` })} /> : null}
                {involved || owner ? <Button title="Mark as paid" disabled={busy || data.offline || !trip.lastPaid} onPress={() => markPaid(t, words)} /> : null}
              </View>
            );
          })}
          <Text style={s.muted}>Money moves in your UPI app. Trailmate only records it.</Text>
          {trip.payments.length ? <Text accessibilityRole="header" style={s.heading}>Paid</Text> : null}
          {trip.payments.map((p) => <Text key={p.id} style={s.text}>{`${nameOf(trip, p.from)} paid ${p.to === trip.me ? "you" : nameOf(trip, p.to)} ${money(p.amount)}`}</Text>)}
          {/* the lists hold the newest 100 of each: past that the sums would not match the balances */}
          {trip.expenses.length < 100 && trip.payments.length < 100 ? <Text accessibilityRole="header" style={s.heading}>How this adds up</Text> : null}
          {trip.expenses.length < 100 && trip.payments.length < 100 && tally(trip.members.map((m) => m.id), trip.expenses, trip.payments).map((r) => (
            <View key={r.id} style={s.section}>
              <Text style={s.heading}>{nameOf(trip, r.id)}</Text>
              <Text style={s.muted}>{`Paid for bills ${money(r.paid)}, own share ${money(r.share)}${r.sent ? `, paid back ${money(r.sent)}` : ""}${r.received ? `, got back ${money(r.received)}` : ""}`}</Text>
              <Text style={s.text}>{r.net > 0 ? `Gets ${money(r.net)}` : r.net < 0 ? `Owes ${money(-r.net)}` : trip.transfers.some((t) => t.from === r.id || t.to === r.id) ? "Net zero" : "All even"}</Text>
            </View>
          ))}
          <Text style={s.muted}>You only pay the people who paid for your share. Bills between the same two people are set off against each other.</Text>
        </>
      ) : null}
    </Page>
  );
}

// Adding a bill [20] with the four ways to split it, and the "saved" screen after [21].
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { usePreventRemove } from "@react-navigation/native";
import * as Crypto from "expo-crypto";
import { useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { ask } from "./Dialog";
import { billSplit, parseMajor, splitExpense, type Mode } from "@trailmate/shared";
import { ApiError, send } from "./api";
import type { AppRoutes } from "./places";
import { money, nameOf, useTrip } from "./trip-data";
import { Page } from "./TripGate";
import { Badge, Button, colors, Field, font, Icon, Press, s, useAction } from "./ui";

const MODES: [Mode, string][] = [["equal", "Equally"], ["exact", "Amounts"], ["shares", "Shares"], ["percent", "Percent"]];

export function AddBill({ navigation, route }: NativeStackScreenProps<AppRoutes, "AddBill">) {
  const { id } = route.params;
  const { data, error, reload } = useTrip(id);
  const [amount, setAmount] = useState("");
  const [title, setTitle] = useState("");
  const [payer, setPayer] = useState<string>();
  const [mode, setMode] = useState<Mode>("equal");
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [left, setLeft] = useState<string[]>([]);
  const [saved, setSaved] = useState<"sent" | "kept">();
  const billId = useRef(Crypto.randomUUID()); // kept until saved, so a retry cannot add the bill twice
  const { busy, message, run } = useAction();

  usePreventRemove(!saved && (busy || !!amount || !!title), ({ data: leaving }) => {
    if (busy) return; // wait for the save to answer
    ask("Leave without saving?", "This bill will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => navigation.dispatch(leaving.action) },
    ]);
  });

  if (saved) {
    return (
      <View style={[s.page, { flex: 1, justifyContent: "center", backgroundColor: colors.page }]}>
        <Badge name="check" />
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={s.title}>{saved === "sent" ? "Bill saved" : "Saved on this phone"}</Text>
        <Text style={s.text}>{saved === "sent" ? "Everyone on the trip can see it." : "It is sent the next time the trip connects."}</Text>
        <Button title="Back to trip" primary onPress={() => navigation.goBack()} />
      </View>
    );
  }

  const trip = data?.trip;
  const ids = trip?.members.map((m) => m.id) ?? [];
  const paidBy = payer ?? trip?.me ?? "";
  let total = 0;
  try { total = parseMajor(amount.trim(), "INR"); } catch { /* the message below covers it */ }
  const made = total > 0 ? billSplit(mode, total, ids, typed, left) : { problem: amount.trim() ? "Enter an amount like 250 or 250.50" : "Enter the amount" };
  // the same sums the server does, so what is shown is what is saved
  const shares = "split" in made ? splitExpense(total, made.split, paidBy) : {};

  const save = () => void run(async () => {
    if (!("split" in made)) return;
    const what = title.trim();
    try {
      setSaved(await send(`/trips/${id}/expenses`, { id: billId.current, title: what, amount: total, paidBy, split: made.split }, `${what} ${money(total)}`));
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      billId.current = Crypto.randomUUID();
      await reload();
      throw new Error("An earlier version of this bill was already saved. Check the trip before saving again.", { cause: e });
    }
  });

  return (
    <Page title="Add a bill" onBack={() => navigation.goBack()} loading={!trip} error={error} onRetry={() => void reload()}>
      {trip ? (
        <>
          <View style={b.total}>
            <Text style={b.rupee}>₹</Text>
            <TextInput accessibilityLabel="Amount in rupees" style={b.amount} value={amount} onChangeText={setAmount} keyboardType="decimal-pad"
              placeholder="0" placeholderTextColor="rgba(255,255,255,0.6)" maxLength={12} editable={!busy} />
          </View>
          <Field label="What for" value={title} onChangeText={setTitle} autoCapitalize="sentences" maxLength={120} editable={!busy} />
          <Text style={s.muted}>Paid by</Text>
          <View style={s.row}>
            {trip.members.map((m) => <Button key={m.id} title={nameOf(trip, m.id)} label={`Paid by ${nameOf(trip, m.id)}`} small selected={m.id === paidBy} disabled={busy} onPress={() => setPayer(m.id)} />)}
          </View>
          <Text style={s.muted}>Split</Text>
          <View style={s.row}>
            {MODES.map(([key, label]) => <Button key={key} title={label} small selected={mode === key} disabled={busy} onPress={() => { setMode(key); setTyped({}); }} />)}
          </View>
          {trip.members.map((m) => {
            const who = nameOf(trip, m.id);
            const share = <Text style={b.share}>{money(shares[m.id] ?? 0)}</Text>;
            return mode === "equal" ? (
              <Press key={m.id} accessibilityRole="checkbox" accessibilityLabel={who} accessibilityState={{ checked: !left.includes(m.id) }} disabled={busy}
                onPress={() => setLeft((l) => (l.includes(m.id) ? l.filter((x) => x !== m.id) : [...l, m.id]))} style={b.person}>
                <View style={[b.tick, !left.includes(m.id) && { backgroundColor: colors.violet }]}>{left.includes(m.id) ? null : <Icon name="check" size={18} color="#ffffff" />}</View>
                <Text style={b.who} numberOfLines={1}>{who}</Text>
                {share}
              </Press>
            ) : (
              <View key={m.id} style={b.person}>
                <Text style={b.who} numberOfLines={1}>{who}</Text>
                <TextInput accessibilityLabel={`${who}, ${mode === "exact" ? "amount" : mode}`} style={b.input} value={typed[m.id] ?? ""} editable={!busy}
                  onChangeText={(value) => setTyped((have) => ({ ...have, [m.id]: value }))} keyboardType="decimal-pad" maxLength={10}
                  placeholder={mode === "shares" ? "1" : "0"} placeholderTextColor={colors.muted} />
                {share}
              </View>
            );
          })}
          <Text accessibilityLiveRegion="polite" style={s.message}>{message || (amount && "problem" in made ? made.problem : "")}</Text>
          <Button title="Save bill" icon="check" primary disabled={busy || !title.trim() || !("split" in made)} onPress={save} />
        </>
      ) : null}
    </Page>
  );
}

const b = StyleSheet.create({
  total: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: colors.violet, borderRadius: 28, paddingHorizontal: 20, paddingVertical: 10 },
  rupee: { color: "#fff", fontFamily: font.heavy, fontSize: 40 },
  amount: { flex: 1, color: "#fff", fontFamily: font.heavy, fontSize: 40, padding: 0, minHeight: 64 },
  person: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: 20, padding: 12, minHeight: 60 },
  tick: { width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: colors.violet, alignItems: "center", justifyContent: "center" },
  who: { flex: 1, color: colors.ink, fontFamily: font.medium, fontSize: 16 },
  input: { width: 90, minHeight: 44, borderRadius: 12, backgroundColor: "#fff", color: colors.ink, fontFamily: font.medium, fontSize: 16, textAlign: "right", paddingHorizontal: 10 },
  share: { minWidth: 76, textAlign: "right", color: colors.ink, fontFamily: font.bold, fontSize: 16 },
});

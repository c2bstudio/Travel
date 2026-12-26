import { formatMinor, parseMajor } from "@trailmate/shared";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, ScrollView, Text, View } from "react-native";
import { api, ApiError, cached, flush, send } from "./api";
import { waiting, type Queued } from "./outbox";
import { Button, Field, s, Section, useAction } from "./ui";

type View_ = {
  trip: { id: string; name: string };
  me: string;
  members: { id: string; name: string; role: string }[];
  items: { id: string; name: string; category: string; day: number | null; time: string | null }[];
  expenses: { id: string; title: string; amount: number; paidBy: string; voided: boolean }[];
  balances: Record<string, number>;
  transfers: { from: string; to: string; amount: number }[];
};

const money = (minor: number) => formatMinor(minor, "INR");

export function Trip({ id, onBack }: { id: string; onBack: () => void }) {
  const [trip, setTrip] = useState<View_>();
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [payer, setPayer] = useState<string>();
  const [left, setLeft] = useState<string[]>([]); // members unticked from the split
  const [guest, setGuest] = useState("");
  const [invite, setInvite] = useState("");
  const expenseId = useRef(Crypto.randomUUID()); // kept until saved, so a retry cannot add the bill twice
  const paymentIds = useRef<Record<string, string>>({});
  const { busy, message, setMessage, run } = useAction();
  const [offline, setOffline] = useState(false);
  const [queued, setQueued] = useState<Queued[]>([]);

  const load = useCallback(async () => {
    const refused = await flush();
    const got = await cached<View_>(`/trips/${id}`);
    setTrip(got.data);
    setOffline(got.offline);
    setQueued((await waiting()).filter((q) => q.path.startsWith(`/trips/${id}/`)));
    if (refused) setMessage(refused);
    return got.offline;
  }, [id, setMessage]);
  useEffect(() => { run(async () => void (await load())); }, [load]);

  if (!trip) {
    return (
      <View style={s.page}>
        <Text style={s.message}>{message || "Loading…"}</Text>
        {message ? <Button title="Try again" onPress={() => run(async () => void (await load()))} /> : null}
        <Button title="Back to trips" onPress={onBack} />
      </View>
    );
  }

  const nameOf = (m: string) => trip.members.find((x) => x.id === m)?.name ?? "Someone";
  const paidBy = payer ?? trip.me;
  const sharing = trip.members.filter((m) => !left.includes(m.id)).map((m) => m.id);

  const save = () => run(async () => {
    let minor = 0;
    try {
      minor = parseMajor(amount.trim(), "INR");
    } catch {
      // the parser's wording is for developers; fall through to the message below
    }
    if (minor <= 0) throw new Error("Enter an amount above zero, like 250 or 250.50");
    if (!sharing.length) throw new Error("Pick at least one person");
    try {
      await send(`/trips/${id}/expenses`, {
        id: expenseId.current, title: title.trim(), amount: minor, paidBy, split: { mode: "equal", members: sharing },
      }, `${title.trim()} ${money(minor)}`);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 409) throw e;
      expenseId.current = Crypto.randomUUID();
      await load();
      throw new Error("An earlier version of this bill was already saved. Check the list before saving again.", { cause: e });
    }
    expenseId.current = Crypto.randomUUID();
    setTitle("");
    setAmount("");
    await load();
  });

  const voidExpense = (expense: string, label: string) =>
    Alert.alert("Void expense?", `"${label}" stays in the list, crossed out.`, [
      { text: "Keep", style: "cancel" },
      { text: "Void", style: "destructive", onPress: () => run(async () => { await api(`/trips/${id}/expenses/${expense}/void`, "POST", {}); await load(); }) },
    ]);

  const markPaid = (t: View_["transfers"][number]) => run(async () => {
    const key = `${t.from}:${t.to}:${t.amount}`;
    const paymentId = (paymentIds.current[key] ??= Crypto.randomUUID());
    await api(`/trips/${id}/settlements`, "POST", { id: paymentId, ...t });
    delete paymentIds.current[key]; // confirmed. A failed or unanswered request keeps its id for the retry
    await load();
  });

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Button title="Back to trips" onPress={onBack} />
      <Text accessibilityRole="header" style={s.heading}>{trip.trip.name}</Text>
      <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>

      {offline ? <Text style={s.message}>No connection. This is the last copy; new bills are sent when you are back online.</Text> : null}
      {offline || queued.length ? <Button title="Try to connect" disabled={busy} onPress={() => run(async () => void (await load()))} /> : null}
      {queued.length ? (
        <Section title="Waiting to be sent">
          {queued.map((q) => <Text key={JSON.stringify(q.data)} style={s.text}>{q.label}</Text>)}
        </Section>
      ) : null}

      <Section title="People">
        {trip.members.map((m) => <Text key={m.id} style={s.text}>{m.name}{m.role === "member" ? "" : ` (${m.role})`}</Text>)}
        <Field label="Add someone without an account" editable={!busy} value={guest} onChangeText={setGuest} autoCapitalize="words" />
        <Button title="Add person" disabled={busy || !guest.trim()} onPress={() => run(async () => {
          await api(`/trips/${id}/guests`, "POST", { displayName: guest.trim() });
          setGuest("");
          await load();
        })} />
        <Button title="Make invite code" disabled={busy} onPress={() => run(async () => {
          setInvite((await api<{ token: string }>(`/trips/${id}/invite`, "POST", {})).token);
        })} />
        {invite ? <Text selectable style={s.text}>Send to one friend (works once, 2 days): {invite}</Text> : null}
      </Section>

      <Section title="Add an expense">
        <Field label="For" editable={!busy} value={title} onChangeText={setTitle} autoCapitalize="sentences" />
        <Field label="Amount in rupees" editable={!busy} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
        <Text style={s.muted}>Paid by</Text>
        <View style={s.row}>
          {trip.members.map((m) => <Button key={m.id} title={m.name} label={`Paid by ${m.name}`} selected={m.id === paidBy} onPress={() => setPayer(m.id)} />)}
        </View>
        <Text style={s.muted}>Split equally between</Text>
        <View style={s.row}>
          {trip.members.map((m) => (
            <Button key={m.id} title={m.name} label={`Include ${m.name}`} selected={!left.includes(m.id)}
              onPress={() => setLeft((l) => (l.includes(m.id) ? l.filter((x) => x !== m.id) : [...l, m.id]))} />
          ))}
        </View>
        <Button title="Save expense" primary disabled={busy || !title.trim() || !amount.trim()} onPress={save} />
      </Section>

      <Section title="Expenses">
        {trip.expenses.length === 0 ? <Text style={s.muted}>No expenses yet</Text> : null}
        {trip.expenses.map((x) => (
          <View key={x.id} style={s.row}>
            <Text style={[s.text, x.voided && s.struck]}>{x.title}: {money(x.amount)}, paid by {nameOf(x.paidBy)}</Text>
            {x.voided ? null : <Button title="Void" label={`Void ${x.title}`} disabled={busy} onPress={() => voidExpense(x.id, x.title)} />}
          </View>
        ))}
      </Section>

      <Section title="Balances">
        {trip.members.map((m) => {
          const n = trip.balances[m.id] ?? 0;
          return <Text key={m.id} style={s.text}>{m.name}: {n === 0 ? "settled" : n > 0 ? `is owed ${money(n)}` : `owes ${money(-n)}`}</Text>;
        })}
      </Section>

      <Section title="Settle up">
        {trip.transfers.length === 0 ? <Text style={s.muted}>Everyone is settled</Text> : null}
        {trip.transfers.map((t) => (
          <View key={`${t.from}:${t.to}`} style={s.row}>
            <Text style={s.text}>{nameOf(t.from)} pays {nameOf(t.to)} {money(t.amount)}</Text>
            <Button title="Mark as paid" disabled={busy} onPress={() => markPaid(t)} />
          </View>
        ))}
      </Section>

      <Section title="Plan">
        {trip.items.length === 0 ? <Text style={s.muted}>Add places from the Places tab</Text> : null}
        {trip.items.map((i) => <Text key={i.id} style={s.text}>Day {(i.day ?? 0) + 1}{i.time ? `, ${i.time}` : ""}: {i.name}</Text>)}
      </Section>
    </ScrollView>
  );
}

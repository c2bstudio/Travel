import { useCallback, useEffect, useState } from "react";
import { ScrollView, Text } from "react-native";
import { api, cached, flush } from "./api";
import { Button, Field, s, Section, useAction } from "./ui";

type Summary = { id: string; name: string };

export function TripList({ myName, onOpen }: { myName: string; onOpen: (id: string) => void }) {
  const [trips, setTrips] = useState<Summary[]>();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const { busy, message, setMessage, run } = useAction();

  const load = useCallback(async () => {
    const refused = await flush();
    const got = await cached<{ trips: Summary[] }>("/trips");
    setTrips(got.data.trips);
    if (got.offline) setMessage("No connection. Showing your saved trips.");
    else if (refused) setMessage(refused);
  }, [setMessage]);
  useEffect(() => { run(load); }, [load]);

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>
      <Section title="Your trips">
        {trips === undefined ? <Text style={s.muted}>{busy ? "Loading…" : "Not loaded"}</Text> : null}
        {trips?.length === 0 ? <Text style={s.muted}>No trips yet</Text> : null}
        {trips?.map((t) => <Button key={t.id} title={t.name} onPress={() => onOpen(t.id)} />)}
        {busy ? null : <Button title={trips === undefined ? "Try again" : "Refresh"} onPress={() => run(load)} />}
      </Section>
      <Section title="New trip">
        <Field label="Trip name" value={name} onChangeText={setName} autoCapitalize="sentences" />
        <Button title="Create trip" primary disabled={busy || !name.trim()} onPress={() => run(async () => {
          const made = await api<{ id: string }>("/trips", "POST", { name: name.trim(), displayName: myName });
          onOpen(made.id);
        })} />
      </Section>
      <Section title="Join a trip">
        <Field label="Invite code" value={code} onChangeText={setCode} autoCorrect={false} />
        <Button title="Join trip" disabled={busy || !code.trim()} onPress={() => run(async () => {
          const joined = await api<{ id: string }>("/join", "POST", { token: code.trim(), displayName: myName });
          onOpen(joined.id);
        })} />
      </Section>
    </ScrollView>
  );
}

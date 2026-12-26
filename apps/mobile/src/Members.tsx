// Who is on the trip and how to get more people in [18].
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useState } from "react";
import { Share, StyleSheet, Text, View } from "react-native";
import { ask } from "./Dialog";
import { api } from "./api";
import type { AppRoutes } from "./places";
import { useTrip, type Member } from "./trip-data";
import { Page } from "./TripGate";
import { Button, colors, Field, font, Icon, s, useAction } from "./ui";

const TONES = [colors.tangerine, colors.mint, colors.yellow, colors.pink];

export function Members({ navigation, route }: NativeStackScreenProps<AppRoutes, "Members">) {
  const { id } = route.params;
  const { data, error, reload } = useTrip(id);
  const [code, setCode] = useState("");
  const [guest, setGuest] = useState("");
  const [upi, setUpi] = useState<string>(); // undefined until edited: then the stored id shows
  const { busy, message, setMessage, run } = useAction();
  const trip = data?.trip;
  const me = trip?.members.find((m) => m.id === trip.me);
  const owner = me?.role === "owner";
  const myUpi = upi ?? me?.upi ?? "";

  const remove = (member: Member) => {
    const self = member.id === trip?.me;
    ask(self ? "Leave this trip?" : `Remove ${member.name}?`, "Someone who is part of a bill or payment cannot be removed.", [
      { text: "Cancel", style: "cancel" },
      { text: self ? "Leave" : "Remove", style: "destructive", onPress: () => void run(async () => {
        await api(`/trips/${id}/members/${member.id}`, "DELETE");
        if (self) navigation.popTo("Tabs");
        else await reload();
      }) },
    ]);
  };

  const invite = () => void run(async () => {
    setCode(""); // the old one stops working, so it is not left up to be shared
    setCode((await api<{ token: string }>(`/trips/${id}/invite`, "POST", { minutes: 10080 })).token);
  });

  return (
    <Page title="People" onBack={() => navigation.goBack()} loading={!trip} error={error} onRetry={() => void reload()}>
      {trip ? (
        <>
          {error || message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message || error}</Text> : null}
          {owner ? (
            code ? (
              <View style={s.section}>
                <Text selectable style={m.code}>{code}</Text>
                <Text style={[s.muted, { textAlign: "center" }]}>Works once and ends in 7 days. A new code stops this one.</Text>
                <Button title="Share invite" icon="share-2" primary onPress={() => void Share.share({ message: `Join "${trip.trip.name}" on Trailmate. Choose Trips, Start or join, and enter this code: ${code}` })} />
                <Button title="Make a new invite code" link disabled={busy} onPress={invite} />
              </View>
            ) : (
              <Button title="Make an invite code" icon="share-2" primary disabled={busy} onPress={invite} />
            )
          ) : <Text style={s.muted}>The trip owner can invite more people.</Text>}

          <Text accessibilityRole="header" style={s.heading}>On this trip</Text>
          {trip.members.map((member, i) => (
            <View key={member.id} style={m.person}>
              <View style={[m.avatar, { backgroundColor: TONES[i % TONES.length] }]}><Icon name="user" /></View>
              <View style={{ flex: 1 }}>
                <Text style={m.name}>{member.name}{member.id === trip.me ? " (you)" : ""}</Text>
                <Text style={s.muted}>{member.role === "owner" ? "Owner" : member.role === "guest" ? "Guest, no app" : "Joined"}</Text>
              </View>
              {owner && member.id !== trip.me ? <Button title="Remove" label={`Remove ${member.name}`} link disabled={busy} onPress={() => remove(member)} /> : null}
            </View>
          ))}

          {owner ? (
            <>
              <Field label="Add someone without the app" value={guest} onChangeText={setGuest} autoCapitalize="words" maxLength={60} editable={!busy} />
              <Button title="Add a guest" icon="plus" disabled={busy || !guest.trim()} onPress={() => void run(async () => {
                await api(`/trips/${id}/guests`, "POST", { displayName: guest.trim() });
                setGuest("");
                await reload();
              })} />
            </>
          ) : null}

          <Field label="Your UPI id, so others can pay you" value={myUpi} onChangeText={setUpi} autoCorrect={false} keyboardType="email-address" maxLength={97} editable={!busy} />
          <Button title="Save UPI id" disabled={busy || !myUpi.trim() || myUpi.trim() === (me?.upi ?? "")} onPress={() => void run(async () => {
            if (!/^[\w.-]{2,64}@[A-Za-z]{2,32}$/.test(myUpi.trim())) throw new Error("A UPI id looks like name@bank");
            await api(`/trips/${id}/upi`, "PUT", { upi: myUpi.trim() });
            setUpi(undefined);
            await reload();
            setMessage("UPI id saved");
          })} />

          {me && !owner ? <Button title="Leave trip" link disabled={busy} onPress={() => remove(me)} /> : null}
        </>
      ) : null}
    </Page>
  );
}

const m = StyleSheet.create({
  code: { fontFamily: font.bold, fontSize: 18, color: colors.ink, textAlign: "center" },
  person: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.card, borderRadius: 22, padding: 12 },
  avatar: { width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  name: { color: colors.ink, fontFamily: font.bold, fontSize: 16 },
});

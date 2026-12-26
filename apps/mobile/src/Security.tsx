// Security [27] and deleting the account [28].
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useState } from "react";
import { BackHandler, StyleSheet, Switch, Text, View } from "react-native";
import { ask } from "./Dialog";
import { passwordStrength } from "../../api/public/password.js";
import { api } from "./api";
import { canLock, lockOn, setLock } from "./lock";
import { useLoad, type AppRoutes } from "./places";
import { Page } from "./TripGate";
import { Badge, Button, colors, Field, Row, s, Title, useAction } from "./ui";

type Device = { id: string; client: "web" | "phone"; lastSeenAt: string; current: boolean };
/** Ends the session on this phone and clears what it kept. */
type Gone = { onGone: () => Promise<void> };

export function Security({ navigation }: NativeStackScreenProps<AppRoutes, "Security">) {
  const { data, error, reload } = useLoad<{ sessions: Device[] }>("/account/sessions");
  const [locked, setLocked] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const { busy, message, setMessage, run } = useAction();
  const strength = passwordStrength(password, "", "");

  useEffect(() => { void lockOn().then(setLocked); }, []);

  const toggle = (on: boolean) => void run(async () => {
    await setLock(on);
    setLocked(on);
  });
  const change = () => void run(async () => {
    await api("/account/password", "POST", { current, password });
    setCurrent("");
    setPassword("");
    setAgain("");
    setChanging(false);
    setMessage("Password changed. This phone stays signed in; your other devices are signed out.");
    reload();
  });
  const remove = (d: Device) => ask("Sign that device out?", "It will need the password again.", [
    { text: "Keep", style: "cancel" },
    { text: "Sign it out", style: "destructive", onPress: () => void run(async () => { await api(`/account/sessions/${d.id}`, "DELETE"); reload(); }) },
  ]);
  const others = () => ask("Sign out other devices?", "This phone stays signed in. Every other device will need the password.", [
    { text: "Cancel", style: "cancel" },
    { text: "Sign out", style: "destructive", onPress: () => void run(async () => { await api("/account/sign-out-others", "POST", {}); setMessage("Other devices are signed out."); reload(); }) },
  ]);

  return (
    <Page title="Security" onBack={() => navigation.goBack()} loading={false} error="" onRetry={() => {}}>
      <View style={k.toggle}>
        <Text style={[s.heading, { flex: 1, fontSize: 17 }]}>Lock with fingerprint</Text>
        <Switch accessibilityLabel="Lock with fingerprint" value={locked} disabled={busy || (!locked && !canLock())} onValueChange={toggle} trackColor={{ true: colors.violet }} />
      </View>
      <Text style={s.muted}>{locked || canLock() ? "Asked when you open the app." : "Add a fingerprint in the phone's settings to use this."}</Text>
      {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
      <Row icon="key-round" tone={colors.mint} title="Change password" onPress={() => setChanging((open) => !open)} />
      {changing ? (
        <>
          <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry maxLength={200} editable={!busy} />
          <Field label="New password, 8 or more characters" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" maxLength={200} editable={!busy} />
          {strength ? <Text accessibilityLiveRegion="polite" style={s.muted}>Password strength: {strength}</Text> : null}
          <Field label="Type the new password again" value={again} onChangeText={setAgain} secureTextEntry autoComplete="new-password" maxLength={200} editable={!busy} />
          {again && again !== password ? <Text accessibilityLiveRegion="polite" style={s.message}>The two new passwords are not the same</Text> : null}
          <Button title="Save new password" primary disabled={busy || !current || password.length < 8 || again !== password} onPress={change} />
        </>
      ) : null}
      <Text accessibilityRole="header" style={s.heading}>Signed-in devices</Text>
      {error ? <Text accessibilityLiveRegion="polite" style={s.message}>{error}</Text> : null}
      {error ? <Button title="Try again" small onPress={reload} /> : null}
      {data?.sessions.map((d) => (
        <Row key={d.id} icon={d.current || d.client === "phone" ? "smartphone" : "monitor"} tone={colors.tangerine}
          title={d.current ? "This phone" : d.client === "phone" ? "A phone" : "Web browser"}
          sub={d.current ? "Active now" : `Last used ${new Date(d.lastSeenAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}
          action={d.current ? undefined : "Remove"} onPress={d.current ? undefined : () => remove(d)} />
      ))}
      <Button title="Sign out other devices" disabled={busy} onPress={others} />
      <Button title="Delete account" link onPress={() => navigation.navigate("DeleteAccount")} />
    </Page>
  );
}

export function DeleteAccount({ navigation, onGone }: NativeStackScreenProps<AppRoutes, "DeleteAccount"> & Gone) {
  const [password, setPassword] = useState("");
  const { busy, message, run } = useAction();
  // once the deletion is under way there is no way back that would keep the account
  useEffect(() => {
    if (!busy) return;
    const held = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => held.remove();
  }, [busy]);
  return (
    <Page title="Delete account" onBack={() => { if (!busy) navigation.goBack(); }} loading={false} error="" onRetry={() => {}}>
      <Badge name="triangle-alert" tone={colors.pink} />
      <Title>Delete your account?</Title>
      <Text style={s.muted}>Your profile, reviews, saved places and the trips nobody else has joined are deleted. Shared bills stay, under “Former member”. You cannot undo this.</Text>
      <Field label="Current password" value={password} onChangeText={setPassword} secureTextEntry maxLength={200} editable={!busy} />
      {message ? <Text accessibilityLiveRegion="polite" style={[s.message, { color: colors.danger }]}>{message}</Text> : null}
      <Button title={busy ? "Deleting…" : "Delete my account"} danger disabled={busy || !password} onPress={() => void run(async () => {
        await api("/account/delete", "POST", { password });
        await onGone();
      })} />
      <Button title="Keep my account" disabled={busy} onPress={() => navigation.goBack()} />
    </Page>
  );
}

const k = StyleSheet.create({ toggle: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 } });

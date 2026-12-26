// Keeps the signed-in app shut until the fingerprint lock, when it is on, has been passed.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppState, Modal, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { coverAsks } from "./Dialog";
import { lockOn, unlock } from "./lock";
import { Badge, Button, colors, s, Title, useAction } from "./ui";

/** Time away after which it asks again, so a look at another app does not. */
const AWAY = 60_000;

export function Gate({ children, onSignOut }: { children: ReactNode; onSignOut: () => void }) {
  const [locked, setLocked] = useState<boolean>(); // unknown until the keystore answers
  const opened = useRef(false); // once open, the screens stay mounted behind the lock
  const left = useRef(0);
  const { busy, message, run } = useAction();
  if (locked === false) opened.current = true;
  const open = () => void run(async () => { await unlock(); setLocked(false); });
  useEffect(() => {
    coverAsks(locked !== false); // nothing with account data opens over the lock
    return () => coverAsks(false);
  }, [locked]);

  useEffect(() => {
    // a setting that cannot be read counts as on: the unlock button reads it again
    void lockOn().catch(() => true).then((on) => { setLocked(on); if (on) open(); });
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "background") left.current = Date.now();
      else if (state === "active" && left.current && Date.now() - left.current > AWAY) {
        left.current = 0;
        setLocked(true); // covered before anything is read
        open(); // lets straight through when the lock is off
      }
    });
    return () => sub.remove();
  }, []);

  const screen = (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={[s.page, { flex: 1, justifyContent: "center" }]}>
        <Badge name="shield-check" tone={colors.mint} />
        <Title>Trailmate is locked</Title>
        {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
        <Button title="Unlock with fingerprint" primary disabled={busy} onPress={open} />
        <Button title="Sign out" link onPress={onSignOut} />
      </View>
    </SafeAreaView>
  );
  if (!opened.current) return locked ? screen : <View style={{ flex: 1, backgroundColor: colors.page }} />;
  return (
    <>
      {children}
      {locked ? <Modal visible animationType="none" onRequestClose={() => {}}>{screen}</Modal> : null}
    </>
  );
}

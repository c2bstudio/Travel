// The app's own dialog, used in place of the system alert. Same arguments as Alert.alert.
// Permission prompts, the fingerprint prompt, the file picker and share sheet stay the phone's own.
import { useEffect, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, colors, font, s, useReducedMotion } from "./ui";

type Choice = { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };
type Options = { onDismiss?: () => void; overLock?: boolean };
type Question = { title: string; message?: string; choices: Choice[] } & Options;

let waiting: Question[] = []; // shown one after the other, oldest first
let redraw = () => {};

export const ask = (title: string, message?: string, choices: Choice[] = [{ text: "OK" }], options?: Options) => {
  waiting = [...waiting, { title, message, choices, ...options }];
  redraw();
};

let covered = false;
/** While the app lock covers the screen, only a question marked `overLock` is shown. The rest wait. */
export function coverAsks(on: boolean) {
  covered = on;
  redraw();
}

/** The back button answers like the cancel choice. */
const cancel = (q: Question) => (q.onDismiss ?? q.choices.find((c) => c.style === "cancel")?.onPress)?.();

/** For the end of a session: nothing asked about one account stays on screen, and nobody is left waiting. */
export function clearAsks() {
  const left = waiting;
  waiting = [];
  redraw();
  left.forEach(cancel);
}

/** Put once, at the top of the app. */
export function Dialogs() {
  const [, setDrawn] = useState(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    redraw = () => setDrawn((n) => n + 1);
    redraw();
    return () => { redraw = () => {}; };
  }, []);
  const q = covered ? waiting.find((other) => other.overLock) : waiting[0];
  if (!q) return null;
  /** Closes this one first, so a choice that asks a second question is not wiped. False when already answered. */
  const close = () => {
    if (!waiting.includes(q)) return false;
    waiting = waiting.filter((other) => other !== q);
    redraw();
    return true;
  };
  const dismiss = () => { if (close()) cancel(q); };
  return (
    <Modal transparent visible statusBarTranslucent animationType={reduced === false ? "fade" : "none"} onRequestClose={dismiss}>
      <View style={k.shade}>
        <View style={k.card} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={{ gap: 12 }}>
            <Text accessibilityRole="header" style={k.title}>{q.title}</Text>
            {q.message ? <Text style={s.text}>{q.message}</Text> : null}
            {q.choices.map((c) => (
              <Button key={c.text} title={c.text} danger={c.style === "destructive"} primary={!c.style && q.choices.length > 1}
                onPress={() => { if (close()) c.onPress?.(); }} />
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const k = StyleSheet.create({
  shade: { flex: 1, backgroundColor: "rgba(29,22,80,0.55)", justifyContent: "center", padding: 24 },
  card: { backgroundColor: colors.page, borderRadius: 28, padding: 20, maxHeight: "85%" },
  title: { color: colors.ink, fontFamily: font.heavy, fontSize: 22 },
});

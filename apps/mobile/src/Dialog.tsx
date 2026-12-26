// The app's own dialog, used in place of the system alert. Same arguments as Alert.alert.
// Permission prompts, the fingerprint prompt, the file picker and share sheet stay the phone's own.
import { useEffect, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { Button, colors, font, s, useReducedMotion } from "./ui";

type Choice = { text: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };
type Question = { title: string; message?: string; choices: Choice[]; onDismiss?: () => void };

let show: (q: Question) => void = () => {};

export const ask = (title: string, message?: string, choices: Choice[] = [{ text: "OK" }], options?: { onDismiss?: () => void }) =>
  show({ title, message, choices, onDismiss: options?.onDismiss });

/** Put once, at the top of the app. */
export function Dialogs() {
  const [q, setQ] = useState<Question>();
  const reduced = useReducedMotion();
  useEffect(() => {
    show = setQ;
    return () => { show = () => {}; };
  }, []);
  if (!q) return null;
  // back button: the same as the cancel choice
  const dismiss = () => { setQ(undefined); (q.onDismiss ?? q.choices.find((c) => c.style === "cancel")?.onPress)?.(); };
  return (
    <Modal transparent visible statusBarTranslucent animationType={reduced === false ? "fade" : "none"} onRequestClose={dismiss}>
      <View style={k.shade}>
        <View style={k.card} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={{ gap: 12 }}>
            <Text accessibilityRole="header" style={k.title}>{q.title}</Text>
            {q.message ? <Text style={s.text}>{q.message}</Text> : null}
            {q.choices.map((c) => (
              <Button key={c.text} title={c.text} danger={c.style === "destructive"} primary={!c.style && q.choices.length > 1}
                // closed first, so a choice that asks a second question is not wiped
                onPress={() => { setQ(undefined); c.onPress?.(); }} />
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

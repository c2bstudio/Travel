import { useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from "react-native";

export const colors = { ink: "#1d2433", muted: "#556070", line: "#c9ced8", accent: "#a63d14", page: "#f6f7f9" };

export function Button({ title, onPress, primary, selected, disabled, label }: {
  title: string; onPress: () => void; primary?: boolean; selected?: boolean; disabled?: boolean; label?: string;
}) {
  const filled = primary || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.button, filled && s.filled, disabled && s.off]}
    >
      <Text style={[s.text, filled && s.onFill]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={s.field}>
      <Text style={s.muted}>{label}</Text>
      <TextInput accessibilityLabel={label} style={s.input} autoCapitalize="none" {...props} />
    </View>
  );
}

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>{title}</Text>
    {children}
  </View>
);

/** Runs one action at a time and keeps its error message for the screen. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const running = useRef(false); // state updates too late to stop a fast double tap
  async function run(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, message, setMessage, run };
}

export const s = StyleSheet.create({
  page: { padding: 16, gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  section: { backgroundColor: "#fff", borderColor: colors.line, borderWidth: 1, borderRadius: 6, padding: 12, gap: 8 },
  heading: { fontSize: 17, fontWeight: "600", color: colors.ink },
  text: { color: colors.ink, fontSize: 15 },
  muted: { color: colors.muted },
  message: { color: colors.accent },
  struck: { textDecorationLine: "line-through", color: colors.muted },
  field: { gap: 4 },
  input: { borderColor: colors.line, borderWidth: 1, borderRadius: 4, padding: 10, backgroundColor: "#fff", color: colors.ink },
  button: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, borderRadius: 4, borderWidth: 1, borderColor: colors.line, backgroundColor: "#fff" },
  filled: { backgroundColor: colors.accent, borderColor: colors.accent },
  onFill: { color: "#fff" },
  off: { opacity: 0.5 },
});

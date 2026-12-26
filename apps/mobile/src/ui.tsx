// Style D (Tropical Pop): the colours, type, controls and movement every screen uses.
import { Image } from "expo-image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type TextProps } from "react-native";
import { ICONS, type IconName } from "./icons";

export const colors = {
  violet: "#4733c9", ink: "#1d1650", muted: "#56507e", card: "#f1efff", line: "#e4e0f7", page: "#ffffff",
  tangerine: "#ff7a2f", mint: "#c4f0dd", yellow: "#ffe36e", pink: "#ffd3e2", danger: "#c2255c", good: "#8a5a00", strong: "#17714a",
};
export const font = { regular: "Outfit_400Regular", medium: "Outfit_600SemiBold", bold: "Outfit_700Bold", heavy: "Outfit_800ExtraBold" };

export function useReducedMotion() {
  const [reduced, setReduced] = useState<boolean>(); // unknown until the phone answers: nothing moves before that
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setReduced, () => setReduced(false));
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

export function Icon({ name, size = 24, color = colors.ink, fill = "none" }: { name: IconName; size?: number; color?: string; fill?: string }) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="${fill}" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  // Android reads inline images only as base64
  return <Image accessible={false} source={{ uri: `data:image/svg+xml;base64,${btoa(svg)}` }} style={{ width: size, height: size }} />;
}

/** Content rises into place, each item a moment after the one before. Still when the phone asks for less motion. */
export function Rise({ index = 0, children }: { index?: number; children: ReactNode }) {
  const reduced = useReducedMotion();
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced === undefined) return;
    Animated.timing(shown, { toValue: 1, duration: reduced ? 0 : 280, delay: reduced ? 0 : index * 40, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [index, reduced, shown]);
  return <Animated.View style={{ opacity: shown, transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] }}>{children}</Animated.View>;
}

/** A touch target that sinks a little while pressed. */
/** `placement` positions the touch target itself; `style` only dresses what is inside it. */
export function Press({ children, style, placement, onPress, disabled, ...a11y }: {
  children: ReactNode; style?: object | object[]; placement?: object; onPress: () => void; disabled?: boolean;
  accessibilityRole?: "button" | "tab" | "checkbox" | "radio"; accessibilityLabel?: string; accessibilityState?: { selected?: boolean; checked?: boolean; disabled?: boolean };
}) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const to = (value: number) => Animated.timing(scale, { toValue: reduced === false ? value : 1, duration: 90, useNativeDriver: true }).start();
  return (
    <Pressable accessibilityRole="button" {...a11y} style={placement} disabled={disabled} onPress={onPress} onPressIn={() => to(0.96)} onPressOut={() => to(1)}>
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

export function Button({ title, onPress, primary, selected, link, disabled, label, small, icon, danger }: {
  title: string; onPress: () => void; primary?: boolean; selected?: boolean; link?: boolean; disabled?: boolean; label?: string; small?: boolean; icon?: IconName; danger?: boolean;
}) {
  const filled = primary || selected || danger;
  return (
    <Press accessibilityLabel={label ?? title} accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      style={[s.button, small && s.small, filled && s.filled, danger && s.danger, link && s.link, disabled && s.off]}>
      {icon ? <Icon name={icon} size={small ? 18 : 22} color={filled ? "#ffffff" : colors.ink} /> : null}
      <Text style={[s.buttonText, small && s.smallText, filled && s.onFill, link && s.linkText]}>{title}</Text>
    </Press>
  );
}

export function Field({ label, secureTextEntry, ...props }: TextInputProps & { label: string }) {
  const [hidden, setHidden] = useState(true);
  return (
    <View style={s.field}>
      <View style={{ flex: 1 }}>
        <Text style={s.label}>{label}</Text>
        <TextInput accessibilityLabel={label} style={s.input} autoCapitalize="none" autoCorrect={secureTextEntry ? false : undefined} placeholderTextColor={colors.muted} secureTextEntry={secureTextEntry && hidden} {...props} />
      </View>
      {secureTextEntry ? (
        <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Show password" : "Hide password"} onPress={() => setHidden(!hidden)} style={s.eye}>
          <Icon name={hidden ? "eye" : "eye-off"} color={colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

export const Title = ({ children, style, ...props }: TextProps) => <Text accessibilityRole="header" style={[s.title, style]} {...props}>{children}</Text>;

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <View style={s.section}>
    <Text accessibilityRole="header" style={s.heading}>{title}</Text>
    {children}
  </View>
);

/** The tilted colour tile behind a single icon: check email, empty and error states. */
export const Badge = ({ name, tone = colors.mint }: { name: IconName; tone?: string }) => (
  <View style={[s.badge, { backgroundColor: tone }]}><Icon name={name} size={56} /></View>
);

/** A tappable line: a colour tile with an icon, a title, and sometimes a second line or an action. */
export const Row = ({ icon, tone = colors.card, title, sub, action, onPress }: { icon: IconName; tone?: string; title: string; sub?: string; action?: string; onPress?: () => void }) => {
  const body = (
    <>
      <View style={[s.tile, { backgroundColor: tone }]}><Icon name={icon} size={22} /></View>
      <View style={{ flex: 1 }}>
        <Text style={s.rowTitle}>{title}</Text>
        {sub ? <Text style={s.muted}>{sub}</Text> : null}
      </View>
      {action ? <Text style={s.linkText}>{action}</Text> : null}
    </>
  );
  return onPress ? <Press accessibilityLabel={[title, sub, action].filter(Boolean).join(", ")} onPress={onPress} style={s.line}>{body}</Press> : <View style={s.line}>{body}</View>;
};

/** Back button and title, on every screen that was opened from another. */
export const Header = ({ title, onBack }: { title: string; onBack: () => void }) => (
  <View style={s.header}>
    <Press accessibilityLabel="Back" onPress={onBack} style={s.back}><Icon name="arrow-left" /></Press>
    <Title style={s.headerTitle} numberOfLines={1}>{title}</Title>
  </View>
);

/** Nothing to show, or something went wrong: say what happened and offer the next step. */
export const Empty = ({ icon, tone, text, action, onPress }: { icon: IconName; tone?: string; text: string; action?: string; onPress?: () => void }) => (
  <View style={s.empty}>
    <Badge name={icon} tone={tone} />
    <Text accessibilityLiveRegion="polite" style={[s.text, { textAlign: "center" }]}>{text}</Text>
    {action && onPress ? <Button title={action} primary onPress={onPress} /> : null}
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
  page: { padding: 20, gap: 12 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8, alignItems: "center" },
  title: { fontFamily: font.heavy, fontSize: 32, lineHeight: 36, color: colors.ink },
  section: { backgroundColor: colors.card, borderRadius: 24, padding: 16, gap: 10 },
  heading: { fontSize: 20, fontFamily: font.bold, color: colors.ink },
  text: { color: colors.ink, fontSize: 16, fontFamily: font.regular },
  muted: { color: colors.muted, fontSize: 15, fontFamily: font.regular },
  message: { color: colors.violet, fontSize: 15, fontFamily: font.medium },
  struck: { textDecorationLine: "line-through", color: colors.muted },
  field: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderRadius: 18, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 16, paddingTop: 8 },
  label: { color: colors.muted, fontSize: 12, fontFamily: font.medium },
  input: { minHeight: 40, paddingVertical: 4, paddingHorizontal: 0, color: colors.ink, fontSize: 17, fontFamily: font.medium },
  eye: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  button: { minHeight: 52, flexDirection: "row", gap: 8, justifyContent: "center", alignItems: "center", paddingHorizontal: 20, borderRadius: 18, backgroundColor: "#fff", borderWidth: 1, borderColor: colors.line }, // shows on white and on cards
  buttonText: { color: colors.ink, fontSize: 17, fontFamily: font.bold },
  small: { minHeight: 44, paddingHorizontal: 14, borderRadius: 14 },
  smallText: { fontSize: 15 },
  filled: { backgroundColor: colors.violet, borderColor: colors.violet },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
  onFill: { color: "#fff" },
  link: { minHeight: 44, backgroundColor: "transparent", borderWidth: 0 },
  linkText: { color: colors.violet, fontFamily: font.bold },
  line: { flexDirection: "row", alignItems: "center", gap: 12, padding: 10, minHeight: 64, borderRadius: 22, backgroundColor: colors.card },
  tile: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line },
  rowTitle: { color: colors.ink, fontSize: 16, fontFamily: font.bold },
  off: { opacity: 0.5 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  back: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.card, alignItems: "center", justifyContent: "center" },
  headerTitle: { fontSize: 22, lineHeight: 28, flex: 1 },
  empty: { alignItems: "stretch", gap: 16, paddingVertical: 32 },
  badge: { width: 120, height: 120, borderRadius: 40, alignSelf: "center", alignItems: "center", justifyContent: "center", transform: [{ rotate: "-7deg" }] },
});

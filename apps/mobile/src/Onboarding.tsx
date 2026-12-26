// Four short questions after the first sign-in (docs/18, flow 1). Skipping is remembered on this phone.
import { Image } from "expo-image";
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "./api";
import { Button, colors, font, Press, Rise, s, Title, useAction } from "./ui";

type Choice = [value: string, label: string, photo: number];
const PHOTOS = {
  basilica: require("../assets/photos/basilica.jpg"), varkala: require("../assets/photos/varkala.jpg"),
  palolem: require("../assets/photos/palolem.jpg"), hampi: require("../assets/photos/hampi.jpg"),
  aguada: require("../assets/photos/aguada.jpg"), falls: require("../assets/photos/falls.jpg"),
};
const STEPS: { key: "traveller" | "interests" | "budget" | "transport"; title: string; many?: boolean; choices: Choice[] }[] = [
  { key: "traveller", title: "Who do you travel with?", choices: [["solo", "Just me", PHOTOS.basilica], ["couple", "Partner", PHOTOS.varkala], ["friends", "Friends", PHOTOS.palolem], ["family", "Family", PHOTOS.hampi], ["work", "Work", PHOTOS.aguada]] },
  { key: "interests", title: "What do you like?", many: true, choices: [["attraction", "Sights", PHOTOS.aguada], ["restaurant", "Food", PHOTOS.palolem], ["stay", "Stays", PHOTOS.varkala], ["viewpoint", "Views", PHOTOS.falls]] },
  { key: "budget", title: "What is your budget?", choices: [["low", "Careful", PHOTOS.palolem], ["medium", "Comfortable", PHOTOS.varkala], ["high", "Treat myself", PHOTOS.hampi]] },
  { key: "transport", title: "How do you get around?", choices: [["walk", "On foot", PHOTOS.basilica], ["bike", "Bike", PHOTOS.palolem], ["car", "Car", PHOTOS.falls], ["public", "Bus and train", PHOTOS.falls]] },
];

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const { busy, message, run } = useAction();
  const q = STEPS[step]!;
  const chosen = picked[q.key] ?? [];
  const last = step === STEPS.length - 1;

  const choose = (value: string) => setPicked((p) => {
    const now = p[q.key] ?? [];
    return { ...p, [q.key]: q.many ? (now.includes(value) ? now.filter((v) => v !== value) : [...now, value]) : [value] };
  });
  const next = () => {
    if (!last) return setStep(step + 1);
    void run(async () => {
      await api("/me/preferences", "PUT", { traveller: picked.traveller![0], interests: picked.interests, budget: picked.budget![0], transport: picked.transport![0] });
      onDone();
    });
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page}>
        <Text style={s.muted} accessibilityLabel={`Question ${step + 1} of ${STEPS.length}`}>{step + 1} of {STEPS.length}</Text>
        <View style={o.track}><View style={[o.done, { width: `${((step + 1) / STEPS.length) * 100}%` }]} /></View>
        <Title>{q.title}</Title>
        <Text style={s.muted}>{q.many ? "Pick as many as you like." : "This changes what you see first."}</Text>
        <View style={o.grid}>
          {q.choices.map(([value, label, photo], i) => {
            const on = chosen.includes(value);
            return (
              <View key={`${q.key}-${value}`} style={o.cell}>
                <Rise index={i}>
                  <Press accessibilityRole={q.many ? "checkbox" : "radio"} accessibilityLabel={label} accessibilityState={{ checked: on }} disabled={busy} onPress={() => choose(value)} style={[o.tile, on && o.on]}>
                    <Image source={photo} style={StyleSheet.absoluteFill} contentFit="cover" />
                    <View style={[o.tag, on && { backgroundColor: colors.violet }]}><Text style={o.tagText}>{label}</Text></View>
                  </Press>
                </Rise>
              </View>
            );
          })}
        </View>
        <Text accessibilityLiveRegion="polite" style={[s.message, { color: colors.danger }]}>{message}</Text>
        <Button title={last ? (busy ? "Saving…" : "Finish") : "Continue"} primary disabled={busy || !chosen.length} onPress={next} />
        {step ? <Button title="Back" link disabled={busy} onPress={() => setStep(step - 1)} /> : null}
        <Button title="Skip" link disabled={busy} onPress={onDone} />
      </ScrollView>
    </SafeAreaView>
  );
}

const o = StyleSheet.create({
  track: { height: 8, borderRadius: 4, backgroundColor: colors.line },
  done: { height: 8, borderRadius: 4, backgroundColor: colors.violet },
  grid: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -6 },
  cell: { width: "50%", padding: 6 },
  tile: { height: 120, borderRadius: 24, overflow: "hidden", justifyContent: "flex-end", borderWidth: 4, borderColor: "transparent" },
  on: { borderColor: colors.violet },
  tag: { alignSelf: "flex-start", margin: 8, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: "rgba(29,22,80,0.85)" },
  tagText: { color: "#fff", fontFamily: font.bold, fontSize: 15 },
});

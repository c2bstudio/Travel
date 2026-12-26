// The signed-in app: four tabs and the floating bar. Screens inside a tab get their new look in later phases.
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect, useState } from "react";
import { BackHandler, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Explore } from "./Explore";
import { Profile } from "./Me";
import type { AppRoutes } from "./places";
import { TripList } from "./Trips";
import type { IconName } from "./icons";
import { colors, Icon, Press, Rise, s } from "./ui";

// Expo Go has no native map: load it only where the build includes it.
let OfflineMap: typeof import("./OfflineMap").OfflineMap | undefined;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- an import would crash Expo Go at start
  OfflineMap = (require("./OfflineMap") as typeof import("./OfflineMap")).OfflineMap;
} catch {
  OfflineMap = undefined;
}

const TABS: [key: string, label: string, icon: IconName][] = [["places", "Explore", "compass"], ["trips", "Trips", "briefcase"], ["map", "Offline map", "map"], ["me", "Me", "user"]];

export function Home({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  const [tab, setTab] = useState("places");
  const focused = useIsFocused(); // a screen opened over the tabs handles its own back
  const [tripId, setTripId] = useState<string>();
  const navigation = useNavigation<NativeStackNavigationProp<AppRoutes>>();

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!focused) return false;
      if (tab !== "places") { setTab("places"); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab, focused]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={{ flex: 1 }}>
        <Rise key={tab}>
          <View style={{ height: "100%" }}>
            {tab === "map" ? (
              OfflineMap ? <OfflineMap tripId={tripId} /> : <View style={s.page}><Text style={s.text}>The map needs the installed Trailmate app. It does not work inside Expo Go.</Text></View>
            ) : tab === "places" ? (
              <Explore name={name} />
            ) : tab === "me" ? (
              <Profile name={name} onSignOut={onSignOut} />
            ) : (
              <TripList myName={name} onOpen={(id) => { setTripId(id); navigation.navigate("Trip", { id }); }} />
            )}
          </View>
        </Rise>
      </View>
      <View style={h.bar} accessibilityRole="tablist">
        {TABS.map(([key, label, icon]) => (
          <Press key={key} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: tab === key }} onPress={() => setTab(key)}
            style={[h.tab, tab === key && { backgroundColor: colors.violet }]}>
            <Icon name={icon} size={28} color={tab === key ? "#ffffff" : colors.ink} />
          </Press>
        ))}
      </View>
    </SafeAreaView>
  );
}

const h = StyleSheet.create({
  bar: { flexDirection: "row", justifyContent: "space-evenly", paddingVertical: 10 },
  tab: { width: 64, height: 64, borderRadius: 22, backgroundColor: "#fff", alignItems: "center", justifyContent: "center", elevation: 6, shadowColor: colors.ink },
});

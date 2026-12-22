import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { Alert, BackHandler, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { api, ApiError, cached, clearSession, hasSession } from "./src/api";
import { claim, forget, remember, waiting } from "./src/outbox";
import { Places } from "./src/Places";
import { SignIn } from "./src/SignIn";
import { Trip } from "./src/Trip";
import { TripList } from "./src/Trips";
import { Button, colors, s } from "./src/ui";

// Expo Go has no native map: load it only where the build includes it.
let OfflineMap: typeof import("./src/OfflineMap").OfflineMap | undefined;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- an import would crash Expo Go at start
  OfflineMap = (require("./src/OfflineMap") as typeof import("./src/OfflineMap")).OfflineMap;
} catch {
  OfflineMap = undefined;
}

export default function App() {
  const [me, setMe] = useState<string | null>();
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"trips" | "places" | "map">("trips");
  const [tripId, setTripId] = useState<string>();
  const [open, setOpen] = useState(false);

  async function restore() {
    setError("");
    try {
      if (!(await hasSession())) return setMe(null);
      setMe((await cached<{ name: string }>("/auth/me")).data.name);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await clearSession();
        return setMe(null); // the offline copy stays for this person; signing in as another erases it
      }
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }
  useEffect(() => { void restore(); }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (tab !== "trips") { setTab("trips"); return true; }
      if (open) { setOpen(false); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab, open]);

  const signOut = async () => {
    const unsent = (await waiting()).length;
    if (unsent) {
      const go = await new Promise<boolean>((done) => Alert.alert("Bills not sent yet", `${unsent} will be lost if you sign out now.`, [
        { text: "Stay signed in", style: "cancel", onPress: () => done(false) },
        { text: "Sign out", style: "destructive", onPress: () => done(true) },
      ], { onDismiss: () => done(false) }));
      if (!go) return;
    }
    await forget();
    await api("/auth/logout", "POST", {}).catch(() => {}); // sign out of this phone even when offline
    await clearSession();
    setTripId(undefined);
    setOpen(false);
    setTab("trips");
    setMe(null);
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
        <StatusBar style="dark" />
        {me === undefined ? (
          <View style={s.page}>
            <Text style={s.message}>{error || "Loading…"}</Text>
            {error ? <Button title="Try again" onPress={restore} /> : null}
          </View>
        ) : me === null ? (
          <SignIn onDone={(name, userId) => void claim(userId)
      // kept now, so the app also opens offline if it is closed before it has ever asked again
      .then(() => remember("/auth/me", { name }))
      .catch(() => {}) // no room for a copy is no reason to block signing in
      .finally(() => setMe(name))} />
        ) : (
          <>
            <View style={[s.row, { paddingHorizontal: 16, paddingTop: 8 }]}>
              <Button title="Trips" selected={tab === "trips"} onPress={() => setTab("trips")} />
              <Button title="Places" selected={tab === "places"} onPress={() => setTab("places")} />
              <Button title="Map" selected={tab === "map"} onPress={() => setTab("map")} />
              <View style={{ flex: 1 }} />
              <Button title="Sign out" onPress={signOut} />
            </View>
            {tab === "map" ? (
              OfflineMap ? <OfflineMap tripId={tripId} /> : <View style={s.page}><Text style={s.text}>The map needs the installed Trailmate app. It does not work inside Expo Go.</Text></View>
            ) : tab === "places" ? (
              <Places tripId={tripId} />
            ) : open && tripId ? (
              <Trip key={tripId} id={tripId} onBack={() => setOpen(false)} />
            ) : (
              <TripList myName={me} onOpen={(id) => { setTripId(id); setOpen(true); }} />
            )}
          </>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

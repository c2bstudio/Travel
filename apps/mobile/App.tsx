import { Outfit_400Regular, Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold, useFonts } from "@expo-google-fonts/outfit";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ask, clearAsks, Dialogs } from "./src/Dialog";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { api, ApiError, cached, clearSession, hasSession } from "./src/api";
import { CheckEmail, Forgot, SignIn, SignUp, Splash, Welcome, type AuthRoutes, type SignedIn } from "./src/Auth";
import { Search } from "./src/Explore";
import { AddBill } from "./src/Bill";
import { Emergency } from "./src/Emergency";
import { Home } from "./src/Home";
import { Gate } from "./src/Gate";
import { dropLock } from "./src/lock";
import { Credits, SavedPlaces } from "./src/Me";
import { DeleteAccount, Security } from "./src/Security";
import { Members } from "./src/Members";
import { Plan } from "./src/Plan";
import { Settle } from "./src/Settle";
import { Trip } from "./src/Trip";
import { NewTrip } from "./src/Trips";
import { FilterScreen, List } from "./src/List";
import { Place, Reviews, WriteReview } from "./src/Place";
import type { AppRoutes } from "./src/places";
import { Onboarding } from "./src/Onboarding";
import { forget, recall, refusals, remember, waiting } from "./src/outbox";
import { useReducedMotion } from "./src/ui";

const Stack = createNativeStackNavigator<AuthRoutes>();
const Signed = createNativeStackNavigator<AppRoutes>();
const SKIPPED = "onboarding-skipped";

/** Whether to ask the first-run questions. With no answer from the server, do not get in the way. */
async function needsOnboarding() {
  try {
    if (await recall(SKIPPED)) return false;
    return (await cached<{ preferences: unknown }>("/me/preferences")).data.preferences === null;
  } catch {
    return false;
  }
}

export default function App() {
  const [me, setMe] = useState<{ name: string; ask: boolean } | null>();
  const [error, setError] = useState("");
  const [fonts, fontError] = useFonts({ Outfit_400Regular, Outfit_600SemiBold, Outfit_700Bold, Outfit_800ExtraBold });
  const reduced = useReducedMotion();

  async function restore() {
    setError("");
    try {
      if (!(await hasSession())) return setMe(null);
      const { name } = (await cached<{ name: string }>("/auth/me")).data;
      setMe({ name, ask: await needsOnboarding() });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await clearSession();
        return setMe(null); // the offline copy stays for this person; signing in as another erases it
      }
      setError(e instanceof Error ? e.message : "Something went wrong");
    }
  }
  useEffect(() => { void restore(); }, []);

  // kept now, so the app also opens offline if it is closed before it has ever asked again
  const signedIn: SignedIn = (name) => void remember("/auth/me", { name })
    .catch(() => {}) // no room for a copy is no reason to block signing in
    .then(needsOnboarding)
    .then((ask) => setMe({ name, ask }));

  const signOut = async () => {
    const unsent = await waiting().then((q) => q.length, () => -1); // -1: they cannot be read
    // a notice nobody has acknowledged would go with the sign-out. No names or sums: this can show over the lock
    const unread = await refusals().then((r) => r.length, () => -1); // -1: it cannot be read
    if (unsent || unread) {
      const lost = !unsent ? "" : unsent < 0 ? "Bills waiting on this phone could not be read. They will be lost if you sign out now." : `${unsent} will be lost if you sign out now.`;
      const unsaved = unread < 0 ? "The list of bills that were not saved could not be read. Signing out deletes it." : unread ? "Some bills were not saved and you have not confirmed the notice. To read it, stay signed in and open Trips." : "";
      const go = await new Promise<boolean>((done) => ask(unsent ? "Bills not sent yet" : "Bills not saved", [lost, unsaved].filter(Boolean).join("\n\n"), [
        { text: "Stay signed in", style: "cancel", onPress: () => done(false) },
        { text: "Sign out", style: "destructive", onPress: () => done(true) },
      ], { onDismiss: () => done(false), overLock: true }));
      if (!go) return;
    }
    await forget();
    await api("/auth/logout", "POST", {}).catch(() => {}); // sign out of this phone even when offline
    await leave();
  };

  /** Clears what this phone kept, after the session has ended. */
  const leave = async () => {
    await forget();
    await dropLock().catch(() => {});
    await clearSession();
    clearAsks();
    setMe(null);
  };

  // a font that cannot load must not keep the app shut: the system font is used
  const ready = fonts || fontError;

  return (
    <SafeAreaProvider>
      <StatusBar style={me === undefined || !ready ? "light" : "dark"} />
      {me === undefined || !ready ? (
        <Splash error={error} onRetry={restore} />
      ) : me === null ? (
        <NavigationContainer>
          <Stack.Navigator screenOptions={{ headerShown: false, animation: reduced ? "none" : "slide_from_right" }}>
            <Stack.Screen name="Welcome" component={Welcome} />
            <Stack.Screen name="SignUp" component={SignUp} />
            <Stack.Screen name="CheckEmail">{(props) => <CheckEmail {...props} onDone={signedIn} />}</Stack.Screen>
            <Stack.Screen name="SignIn">{(props) => <SignIn {...props} onDone={signedIn} />}</Stack.Screen>
            <Stack.Screen name="Forgot" component={Forgot} />
          </Stack.Navigator>
        </NavigationContainer>
      ) : (
        <Gate onSignOut={() => void signOut()}>
        {me.ask ? (
          <Onboarding onDone={() => { void remember(SKIPPED, true).catch(() => {}); setMe((was) => was && { ...was, ask: false }); }} />
        ) : (
        <NavigationContainer>
          <Signed.Navigator screenOptions={{ headerShown: false, animation: reduced ? "none" : "slide_from_right" }}>
            <Signed.Screen name="Tabs">{() => <Home name={me.name} onSignOut={signOut} />}</Signed.Screen>
            <Signed.Screen name="Emergency" component={Emergency} />
            <Signed.Screen name="Saved" component={SavedPlaces} />
            <Signed.Screen name="Preferences">{({ navigation }) => <Onboarding onDone={() => navigation.goBack()} />}</Signed.Screen>
            <Signed.Screen name="Security" component={Security} />
            <Signed.Screen name="DeleteAccount">{(props) => <DeleteAccount {...props} onGone={leave} />}</Signed.Screen>
            <Signed.Screen name="Credits" component={Credits} />
            <Signed.Screen name="NewTrip" component={NewTrip} />
            <Signed.Screen name="Trip" component={Trip} />
            <Signed.Screen name="AddBill" component={AddBill} options={{ animation: reduced ? "none" : "slide_from_bottom" }} />
            <Signed.Screen name="Members" component={Members} />
            <Signed.Screen name="Settle" component={Settle} />
            <Signed.Screen name="Plan" component={Plan} />
            <Signed.Screen name="Search" component={Search} options={{ animation: reduced ? "none" : "fade" }} />
            <Signed.Screen name="List" component={List} />
            <Signed.Screen name="Filters" component={FilterScreen} options={{ animation: reduced ? "none" : "slide_from_bottom" }} />
            <Signed.Screen name="Place" component={Place} />
            <Signed.Screen name="Reviews" component={Reviews} />
            <Signed.Screen name="WriteReview" component={WriteReview} options={{ animation: reduced ? "none" : "slide_from_bottom" }} />
          </Signed.Navigator>
        </NavigationContainer>
        )}
        </Gate>
      )}
      <Dialogs />
    </SafeAreaProvider>
  );
}

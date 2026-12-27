// The account screens (docs/18, flow 1): welcome, sign up, check email, sign in, forgot password.
import { Image } from "expo-image";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useEffect, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { passwordStrength } from "../../api/public/password.js";
import { abandonSignIn, api, BASE } from "./api";
import { Badge, Button, colors, Field, font, Icon, Rise, s, Title, useAction } from "./ui";

export type AuthRoutes = {
  Welcome: undefined; SignUp: undefined; CheckEmail: { email?: string }; SignIn: { email?: string } | undefined; Forgot: undefined;
};
type Props<K extends keyof AuthRoutes> = NativeStackScreenProps<AuthRoutes, K>;
export type SignedIn = (name: string, userId: string) => void;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const STRENGTH = { Weak: colors.danger, Good: colors.good, Strong: colors.strong } as const;

function Page({ photo, back, children }: { photo?: number; back?: () => void; children: ReactNode }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
          {back ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={a.back}><Icon name="arrow-left" /></Pressable>
          ) : null}
          {photo ? <Image source={photo} style={a.hero} contentFit="cover" transition={200} accessibilityLabel="" /> : null}
          {(Array.isArray(children) ? children : [children]).map((child, i) => <Rise key={i} index={i}>{child}</Rise>)}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const Note = ({ text }: { text: string }) => <Text accessibilityLiveRegion="polite" style={[s.message, { color: colors.danger }]}>{text}</Text>;

/** A sign-in still under way is given up when its screen is covered (Forgot password) or closed. */
function useLeftScreen(navigation: { addListener: (event: "blur", done: () => void) => () => void }) {
  useEffect(() => {
    const stop = navigation.addListener("blur", abandonSignIn);
    return () => { stop(); abandonSignIn(); };
  }, [navigation]);
}

export function Splash({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <View style={a.splash}>
      <Text style={a.brand}>Trailmate</Text>
      <Text style={a.tag}>{error || "Plan less. Travel more."}</Text>
      {error ? <Button title="Try again" onPress={onRetry} /> : null}
    </View>
  );
}

export function Welcome({ navigation }: Props<"Welcome">) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.ink }}>
      <Image source={require("../assets/photos/falls.jpg")} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessibilityLabel="Dudhsagar waterfall with a train crossing below it" />
      <SafeAreaView style={{ flex: 1, justifyContent: "flex-end" }}>
        <Rise>
          <View style={a.sheet}>
            <Title style={{ color: "#fff" }}>Goa starts at the next milestone</Title>
            <Text style={a.sheetText}>Beaches, forts and food nearby, with hours and distance. It works when the signal drops.</Text>
            <Button title="Get started" primary onPress={() => navigation.navigate("SignUp")} />
            <Button title="I already have an account" onPress={() => navigation.navigate("SignIn")} />
          </View>
        </Rise>
      </SafeAreaView>
    </View>
  );
}

export function SignUp({ navigation }: Props<"SignUp">) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const { busy, message, setMessage, run } = useAction();
  const strength = passwordStrength(password, email, name);

  const create = () => run(async () => {
    // the server answers every bad field with one message, so say which one here
    if (!name.trim()) throw new Error("Add your name");
    if (!EMAIL.test(email.trim())) throw new Error("Enter a valid email address");
    if (password.length < 8) throw new Error("Password needs 8 or more characters");
    if (!accept) throw new Error("Tick the box to accept the terms");
    await api("/auth/signup", "POST", { email: email.trim(), password, name: name.trim(), accept: true });
    navigation.replace("CheckEmail", { email: email.trim() });
  });

  return (
    <Page photo={require("../assets/photos/palolem.jpg")} back={navigation.goBack}>
      <Title>Create your account</Title>
      <Field label="Your name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" maxLength={60} />
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={254} />
      <Field label="Password, 8 or more characters" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" maxLength={200} />
      {strength ? <Text accessibilityLiveRegion="polite" style={[s.muted, { color: STRENGTH[strength] }]}>Password strength: {strength}</Text> : <View />}
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: accept }} onPress={() => setAccept(!accept)} style={a.check}>
        <View style={[a.box, accept && { backgroundColor: colors.violet }]}>{accept ? <Icon name="check" size={18} color="#fff" /> : null}</View>
        <Text style={[s.text, { flex: 1 }]}>I am 13 or older and accept the terms and privacy notice.</Text>
      </Pressable>
      {([["terms", "Read the terms"], ["privacy", "Read the privacy notice"]] as const).map(([page, title]) => (
        <Button key={page} title={title} link onPress={() => void Linking.openURL(`${BASE}/${page}`).catch(() => setMessage(`Could not open ${BASE}/${page}`))} />
      ))}
      <Note text={message} />
      <Button title={busy ? "Creating…" : "Create account"} primary disabled={busy} onPress={create} />
    </Page>
  );
}

export function CheckEmail({ navigation, route, onDone }: Props<"CheckEmail"> & { onDone: SignedIn }) {
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const { busy, message, run } = useAction();
  useLeftScreen(navigation);

  const confirm = () => run(async () => {
    if (!code.trim() || !password) throw new Error("Enter the code and your password");
    const me = await api<{ name: string; id: string }>("/auth/verify", "POST", { token: code.trim(), password });
    onDone(me.name, me.id);
  });

  return (
    <Page back={() => navigation.popTo("Welcome")}>
      <Badge name="mail" />
      <Title style={{ textAlign: "center" }}>Check your email</Title>
      <Text style={[s.muted, { textAlign: "center" }]}>
        {route.params.email ? `We sent a code to ${route.params.email}.` : "Find the sign-up email."} Paste the code here with your password.
      </Text>
      <Field label="Code from the email" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} maxLength={100} />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry maxLength={200} />
      <Note text={message} />
      <Button title={busy ? "Confirming…" : "Confirm"} primary disabled={busy} onPress={confirm} />
      <Button title="Go to sign in" link onPress={() => navigation.popTo("SignIn", { email: route.params.email })} />
    </Page>
  );
}

export function SignIn({ navigation, route, onDone }: Props<"SignIn"> & { onDone: SignedIn }) {
  const [email, setEmail] = useState(route.params?.email ?? "");
  const [password, setPassword] = useState("");
  const { busy, message, run } = useAction();
  useLeftScreen(navigation);

  const signIn = () => run(async () => {
    if (!email.trim() || !password) throw new Error("Enter your email and password");
    const me = await api<{ name: string; id: string }>("/auth/login", "POST", { email: email.trim(), password });
    onDone(me.name, me.id);
  });

  return (
    <Page photo={require("../assets/photos/aguada.jpg")} back={navigation.goBack}>
      <Title>Welcome back</Title>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={254} />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" maxLength={200} onSubmitEditing={signIn} />
      <Button title="Forgot password?" link onPress={() => navigation.navigate("Forgot")} />
      <Button title="I have a sign-up code" link onPress={() => navigation.navigate("CheckEmail", { email: email.trim() })} />
      <Note text={message} />
      <Button title={busy ? "Signing in…" : "Sign in"} primary disabled={busy} onPress={signIn} />
      <View style={a.lock}><Icon name="lock" size={16} color={colors.muted} /><Text style={s.muted}>Encrypted on this phone before it is sent</Text></View>
    </Page>
  );
}

export function Forgot({ navigation }: Props<"Forgot">) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState("");
  const { busy, message, run } = useAction();
  const send = () => run(async () => {
    if (!EMAIL.test(email.trim())) throw new Error("Enter a valid email address");
    setSent((await api<{ message: string }>("/auth/forgot", "POST", { email: email.trim() })).message);
  });
  return (
    <Page back={navigation.goBack}>
      <Title>Forgot your password?</Title>
      <Text style={s.muted}>Enter your email and we will send a link to set a new one.</Text>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={254} />
      <Note text={message} />
      {sent ? <Text accessibilityLiveRegion="polite" style={s.message}>{sent}</Text> : null}
      <Button title={busy ? "Sending…" : "Send reset link"} primary disabled={busy} onPress={send} />
    </Page>
  );
}

const a = StyleSheet.create({
  splash: { flex: 1, backgroundColor: colors.violet, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  brand: { alignSelf: "stretch", textAlign: "center", fontFamily: font.heavy, fontSize: 56, color: "#fff" }, // full width: Android clips the last letter otherwise
  tag: { fontFamily: font.regular, fontSize: 17, color: "#dcd6ff", textAlign: "center" },
  sheet: { margin: 12, padding: 20, borderRadius: 28, gap: 12, backgroundColor: "rgba(29,22,80,0.92)" },
  sheetText: { fontFamily: font.regular, fontSize: 16, lineHeight: 22, color: "#e5e1ff" },
  back: { width: 48, height: 48, borderRadius: 16, backgroundColor: colors.card, alignItems: "center", justifyContent: "center" },
  hero: { height: 160, borderRadius: 28 },
  check: { flexDirection: "row", gap: 12, alignItems: "center", minHeight: 44 },
  box: { width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: colors.violet, alignItems: "center", justifyContent: "center" },
  lock: { flexDirection: "row", gap: 8, justifyContent: "center", alignItems: "center" },
});

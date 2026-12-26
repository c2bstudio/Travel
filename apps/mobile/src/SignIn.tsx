import { useState } from "react";
import { ScrollView, Text } from "react-native";
import { api } from "./api";
import { Button, Field, s, Section, useAction } from "./ui";

export function SignIn({ onDone }: { onDone: (name: string, email: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const { busy, message, setMessage, run } = useAction();

  const signIn = () => run(async () => {
    if (code.trim() ? !password : !email.trim() || !password) {
      throw new Error(code.trim() ? "Enter your password" : "Enter your email and password");
    }
    const me = code.trim()
      ? await api<{ name: string; id: string }>("/auth/verify", "POST", { token: code.trim(), password })
      : await api<{ name: string; id: string }>("/auth/login", "POST", { email: email.trim(), password });
    onDone(me.name, me.id);
  });
  const signUp = () => run(async () => {
    // the server answers every bad field with one message, so say which one here
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) throw new Error("Enter a valid email address");
    if (password.length < 8) throw new Error("Password needs 8 or more characters");
    if (!name.trim()) throw new Error("Add your name to create an account");
    const res = await api<{ message: string }>("/auth/signup", "POST", { email: email.trim(), password, name: name.trim(), accept: true });
    setMessage(res.message);
  });

  return (
    <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
      <Section title="Sign in">
        <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" maxLength={254} />
        <Field label="Password (8 or more characters)" value={password} onChangeText={setPassword} secureTextEntry maxLength={200} />
        <Field label="Your name (new account only)" value={name} onChangeText={setName} autoCapitalize="words" maxLength={60} />
        <Field label="Confirmation code (first sign-in only)" value={code} onChangeText={setCode} autoCorrect={false} maxLength={100} />
        <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>
        <Button title="Sign in" primary onPress={signIn} disabled={busy} />
        <Text style={s.muted}>Creating an account means you are 13 or older and accept the terms and privacy notice on the web app.</Text>
        <Button title="Create account" onPress={signUp} disabled={busy} />
      </Section>
    </ScrollView>
  );
}

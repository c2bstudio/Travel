// Every trip screen: the frame, the back button, and what shows before the trip has arrived.
import type { ReactNode } from "react";
import { ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors, Empty, Header, s } from "./ui";

export function Page({ title, onBack, error, onRetry, loading, children }: {
  title: string; onBack: () => void; error: string; onRetry: () => void; loading: boolean; children: ReactNode;
}) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Header title={title} onBack={onBack} />
        {!loading ? children : error ? <Empty icon="triangle-alert" tone={colors.pink} text={error} action="Try again" onPress={onRetry} />
          : <Text style={s.muted}>Loading…</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

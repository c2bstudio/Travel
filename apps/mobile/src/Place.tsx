// One place, its reviews, and writing one [12, 13, 14].
import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { Image } from "expo-image";
import { useEffect, useRef, useState } from "react";
import { Animated, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { ask } from "./Dialog";
import { SafeAreaView } from "react-native-safe-area-context";
import { recall } from "./outbox";
import { api } from "./api";
import { CATEGORIES, km, open, useLoad, usePhoto, type AppRoutes, type Detail, type Google, type InTrip, type Mine } from "./places";
import { Button, colors, Empty, font, Header, Icon, Press, s, useAction, useReducedMotion } from "./ui";

export function Place({ navigation, route }: NativeStackScreenProps<AppRoutes, "Place">) {
  const { id, distanceM } = route.params;
  const place = useLoad<Detail>(`/places/${id}`);
  const mine = useLoad<Mine>(`/me/places/${id}`);
  const google = useLoad<Google>(`/places/${id}/google`);
  const photo = usePhoto(id);
  const reduced = useReducedMotion();
  const scroll = useRef(new Animated.Value(0)).current;
  const [saved, setSaved] = useState<boolean>();
  const [trips, setTrips] = useState<{ id: string; name: string }[]>(); // shown once "Add to a trip" is pressed
  const { busy, message, setMessage, run } = useAction();
  useEffect(() => { if (mine.data) setSaved(mine.data.saved); }, [mine.data]);

  const removeFrom = (t: InTrip) => ask(`Remove from ${t.name}?`, t.items.length > 1 ? `All ${t.items.length} stops here leave the plan. The place itself stays.` : "It leaves the plan. The place itself stays.", [
    { text: "Keep", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void run(async () => {
      try {
        for (const item of t.items) await api(`/trips/${t.id}/items/${item}`, "DELETE");
        setMessage(`Removed from ${t.name}`);
      } finally {
        mine.reload(); // part of it may have gone before a failure
      }
    }) },
  ]);

  const p = place.data;
  if (!p) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
        <View style={s.page}>
          <Header title="Place" onBack={() => navigation.goBack()} />
          {place.error ? <Empty icon="triangle-alert" tone={colors.pink} text={place.error} action="Try again" onPress={place.reload} />
            : <View accessibilityLabel="Loading"><View style={d.hero} /><View style={d.line} /><View style={d.line} /></View>}
        </View>
      </SafeAreaView>
    );
  }

  const g = google.data?.status === "ok" ? google.data : undefined;
  const openNow = g?.openNow ?? p.openNow;
  const rating = g?.rating ?? p.rating;
  const count = g?.rating != null ? g.ratingCount : p.reviewCount;
  const stats: [string, string, string, boolean][] = [];
  if (rating != null) stats.push([rating.toFixed(1), g?.rating != null ? "Google rating" : "rating", colors.violet, true]);
  if (distanceM !== undefined) stats.push([km(distanceM), "away", colors.tangerine, true]);
  if (openNow !== null) stats.push([openNow ? "Open" : "Closed", "right now", "#ffffff", false]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.mint }}>
      <Animated.ScrollView contentContainerStyle={s.page} scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scroll } } }], { useNativeDriver: true })}>
        <View style={d.hero}>
          <Animated.View style={[StyleSheet.absoluteFill, reduced === false && { transform: [{ translateY: scroll.interpolate({ inputRange: [0, 20, 1020], outputRange: [0, 0, 400], extrapolate: "clamp" }) }] }]}>
            {photo ? <Image source={{ uri: photo.src }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} accessible={false} />
              : <View style={d.blank}><Icon name={CATEGORIES[p.category]?.icon ?? "map-pin"} size={72} color="#ffffff" /></View>}
          </Animated.View>
          <Press accessibilityLabel="Back" onPress={() => navigation.goBack()} style={s.back} placement={d.floating}><Icon name="arrow-left" /></Press>
        </View>
        {photo ? (
          <Press accessibilityLabel={`Photo by ${photo.credit}, ${photo.license}. Opens its page.`} onPress={() => open(photo.page)}>
            <Text style={d.credit}>{photo.nearby ? "Photo taken nearby: " : "Photo: "}{photo.credit}, {photo.license}</Text>
          </Press>
        ) : null}
        <Text accessibilityRole="header" style={s.title}>{p.name}</Text>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {stats.map(([value, label, tone, light]) => (
            <View key={label} style={[d.stat, { backgroundColor: tone }]}>
              <Text style={[d.statValue, light && s.onFill]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
              <Text style={[s.muted, light && s.onFill]}>{label}</Text>
            </View>
          ))}
        </View>

        <Button primary title="Take me there" onPress={() => open(`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`)} />
        <View style={s.row}>
          <Button title={saved ? "Saved" : "Save"} selected={saved} disabled={busy || saved === undefined} onPress={() => run(async () => {
            await api(`/me/saved/${id}`, saved ? "DELETE" : "PUT");
            setSaved(!saved);
            mine.reload(); // a look begun before this save must not put the old state back
          })} />
          {p.phone ? <Button title="Call" label={`Call ${p.phone}`} onPress={() => open(`tel:${p.phone!.replace(/[^\d+]/g, "")}`)} /> : null}
          {p.website ? <Button title="Website" onPress={() => open(p.website!)} /> : null}
          <Button title={count ? `Reviews (${count})` : "Reviews"} onPress={() => navigation.navigate("Reviews", { id, name: p.name })} />
        </View>
        {mine.error ? <Button title="Could not load your saved and review state. Try again" onPress={mine.reload} /> : null}
        {mine.data?.trips.map((t) => <Button key={t.id} title={`Remove from ${t.name}`} icon="trash-2" disabled={busy} onPress={() => removeFrom(t)} />)}
        {mine.data ? <Button title={mine.data.trips.length ? "Add to another trip or day" : "Add to a trip"} link={mine.data.trips.length > 0} disabled={busy}
          onPress={() => run(async () => {
            const all = (await api<{ trips: { id: string; name: string }[] }>("/trips/view", "POST", {})).trips; // sealed: it carries balances
            // a trip stays on offer while the day it would go to does not have this place yet
            const at = await recall<{ trip: string; day: number }>("plan-day").catch(() => undefined);
            const others = all.filter((t) => !mine.data?.trips.find((had) => had.id === t.id)?.days.includes(at?.trip === t.id ? at.day : 0));
            if (all.length && !others.length) setMessage("It is already in all your trips. To add another day, open that day in the plan first");
            else setTrips(others);
          })} /> : null}
        {trips ? (
          <View style={s.row}>
            {trips.length ? trips.map((t) => <Button key={t.id} title={t.name} label={`Add to ${t.name}`} disabled={busy} onPress={() => run(async () => {
              const at = await recall<{ trip: string; day: number }>("plan-day").catch(() => undefined);
              await api(`/trips/${t.id}/items`, "POST", { placeId: id, day: at?.trip === t.id ? at.day : 0 });
              setTrips(undefined);
              setMessage(`Added to ${t.name}`);
              mine.reload();
            })} />) : <Text style={s.muted}>Start a trip first, on the Trips tab.</Text>}
          </View>
        ) : null}
        {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}

        {p.description ? <View style={d.sheet}><Text style={s.text}>{p.description}</Text></View> : null}
        {g?.hours.length || p.hours || p.address || p.details.length ? (
          <View style={d.sheet}>
            {g?.hours.length ? g.hours.map((h) => <Text key={h} style={s.text}>{h}</Text>) : p.hours ? <Text style={s.text}>Hours: {p.hours}</Text> : null}
            {p.address ? <Text style={s.text}>{p.address}</Text> : null}
            {p.details.map(([label, value]) => <Text key={label} style={s.muted}>{label}: {value}</Text>)}
          </View>
        ) : null}
        {g ? (
          <Press accessibilityLabel="Open this place on Google Maps" onPress={() => g.url && open(g.url)}>
            <Text style={d.credit}>Rating and hours from Google Maps{g.name && g.name !== p.name ? `, listed as ${g.name}` : ""}</Text>
          </Press>
        ) : null}
        <Text style={d.credit}>Map data © OpenStreetMap contributors</Text>
      </Animated.ScrollView>
    </SafeAreaView>
  );
}

const REASONS = [["spam", "Spam"], ["abuse", "Abusive"], ["false", "Not true"], ["personal", "Private details"]] as const;

export function Reviews({ navigation, route }: NativeStackScreenProps<AppRoutes, "Reviews">) {
  const { id, name } = route.params;
  const place = useLoad<Detail>(`/places/${id}`);
  const mine = useLoad<Mine>(`/me/places/${id}`);
  const google = useLoad<Google>(`/places/${id}/google`);
  const [source, setSource] = useState<"google" | "travellers">();
  const [reporting, setReporting] = useState<string>();
  const [reported, setReported] = useState<string[]>([]);
  const { busy, message, run } = useAction();

  const g = google.data?.status === "ok" ? google.data : undefined;
  const from = source ?? (g ? "google" : "travellers");
  const p = place.data;
  const score = from === "google" ? g?.rating : p?.rating;
  const count = from === "google" ? g?.ratingCount ?? 0 : p?.reviewCount ?? 0;
  const own = mine.data?.review;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page}>
        <Header title={name} onBack={() => navigation.goBack()} />
        {place.error ? <Empty icon="triangle-alert" tone={colors.pink} text={place.error} action="Try again" onPress={place.reload} /> : null}
        {g ? (
          <View style={s.row}>
            <Button title="Google" selected={from === "google"} onPress={() => setSource("google")} />
            <Button title="Trailmate travellers" selected={from === "travellers"} onPress={() => setSource("travellers")} />
          </View>
        ) : null}
        {score != null ? (
          <View style={d.score}>
            <Text style={d.scoreValue}>{score.toFixed(1)}</Text>
            <Text style={[s.muted, s.onFill]}>{count} review{count === 1 ? "" : "s"}</Text>
          </View>
        ) : null}
        {from === "travellers" && p?.reviewCount ? [5, 4, 3, 2, 1].map((n) => (
          <View key={n} style={d.barRow} accessible accessibilityLabel={`${p.stars[n - 1]} gave ${n} stars`}>
            <Text style={s.muted}>{n}</Text>
            <View style={d.track}><View style={[d.bar, { width: `${(p.stars[n - 1]! / p.reviewCount) * 100}%` }]} /></View>
          </View>
        )) : null}
        {from === "google" ? g?.reviews.map((r, i) => (
          <View key={i} style={d.review}>
            {r.text ? <Text style={s.text}>{r.text}</Text> : null}
            <Press accessibilityLabel={`Review by ${r.author} on Google`} onPress={() => r.authorUrl && open(r.authorUrl)}>
              <Text style={s.muted}>{r.author}, {r.when}{r.rating === null ? "" : `, ${r.rating} of 5`}</Text>
            </Press>
          </View>
        )) : p?.reviews.map((r) => (
          <View key={r.id} style={d.review}>
            {r.body ? <Text style={s.text}>{r.body}</Text> : null}
            <Text style={s.muted}>{r.author || "A traveller"}, {new Date(r.at).toLocaleDateString()}, {r.rating} of 5</Text>
            {reported.includes(r.id) ? <Text style={s.message}>Reported. Thank you.</Text>
              : reporting === r.id ? (
                <View style={s.row}>
                  {REASONS.map(([reason, label]) => <Button key={reason} title={label} disabled={busy} onPress={() => run(async () => {
                    await api(`/me/reviews/${r.id}/report`, "POST", { reason });
                    setReported((done) => [...done, r.id]);
                  })} />)}
                  <Button link title="Cancel" onPress={() => setReporting(undefined)} />
                </View>
              ) : own?.id === r.id ? null
                : <Button link title="Report" label={`Report the review by ${r.author}`} onPress={() => setReporting(r.id)} />}
          </View>
        ))}
        {from === "travellers" && p && !p.reviews.length ? <Empty icon="star" tone={colors.yellow} text="No traveller has written about this place yet." /> : null}
        {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
        {mine.error ? <Button title="Could not load your review. Try again" onPress={mine.reload} /> : null}
        <Button primary title={own ? "Edit my review" : "Write a review"} disabled={!mine.data} onPress={() => navigation.navigate("WriteReview", { id, name })} />
      </ScrollView>
    </SafeAreaView>
  );
}

export function WriteReview({ navigation, route }: NativeStackScreenProps<AppRoutes, "WriteReview">) {
  const { id, name } = route.params;
  const [had, setHad] = useState<Mine["review"]>();
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [done, setDone] = useState(false);
  const { busy, message, run } = useAction();
  const load = () => run(async () => {
    const got = (await api<Mine>(`/me/places/${id}`)).review;
    setHad(got);
    setRating(got?.rating ?? 0);
    setBody(got?.body ?? "");
  });
  useEffect(() => { void load(); }, [id]);

  const dirty = had !== undefined && (rating !== (had?.rating ?? 0) || body.trim() !== (had?.body ?? ""));
  usePreventRemove(!done && (dirty || busy && had !== undefined), ({ data }) => {
    if (busy) return; // wait for the save to answer
    ask("Leave without posting?", "What you wrote will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => navigation.dispatch(data.action) },
    ]);
  });
  useEffect(() => { if (done) navigation.goBack(); }, [done, navigation]);

  const remove = () => ask("Delete your review?", "It cannot be brought back.", [
    { text: "Keep it", style: "cancel" },
    { text: "Delete", style: "destructive", onPress: () => void run(async () => { await api(`/me/places/${id}/review`, "DELETE"); setDone(true); }) },
  ]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.page }}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Header title={name} onBack={() => navigation.goBack()} />
        <Text accessibilityRole="header" style={s.title}>How was it?</Text>
        {had === undefined ? (
          message ? <Empty icon="triangle-alert" tone={colors.pink} text={message} action="Try again" onPress={load} /> : <Text style={s.muted}>Loading…</Text>
        ) : (
          <>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              {[1, 2, 3, 4, 5].map((n) => (
                <Press key={n} accessibilityRole="radio" accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`} accessibilityState={{ checked: rating === n }}
                  disabled={busy} onPress={() => setRating(n)} style={d.star}>
                  <Icon name="star" size={30} color={n <= rating ? colors.good : colors.muted} fill={n <= rating ? "#c98a0f" : "none"} />
                </Press>
              ))}
            </View>
            <TextInput accessibilityLabel="Your review, optional" placeholder="What should others know? (optional)" placeholderTextColor={colors.muted}
              value={body} onChangeText={setBody} editable={!busy} multiline maxLength={2000} style={d.box} />
            {message ? <Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text> : null}
            <Button primary title={busy ? "Saving…" : had ? "Save review" : "Post review"} disabled={busy || !rating} onPress={() => run(async () => {
              await api(`/me/places/${id}/review`, "PUT", { rating, body: body.trim() });
              setDone(true);
            })} />
            {had ? <Button link title="Delete my review" disabled={busy} onPress={remove} /> : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const d = StyleSheet.create({
  hero: { height: 300, borderRadius: 32, overflow: "hidden", backgroundColor: colors.card },
  blank: { flex: 1, backgroundColor: colors.violet, alignItems: "center", justifyContent: "center" },
  floating: { position: "absolute", top: 14, left: 14, backgroundColor: "#fff" },
  line: { height: 24, borderRadius: 12, backgroundColor: colors.card, marginTop: 16 },
  credit: { color: colors.muted, fontSize: 12, fontFamily: font.regular },
  stat: { flex: 1, borderRadius: 22, padding: 14, minHeight: 88 },
  statValue: { fontFamily: font.heavy, fontSize: 24, color: colors.ink },
  sheet: { backgroundColor: "#fff", borderRadius: 24, padding: 16, gap: 8 },
  score: { backgroundColor: colors.violet, borderRadius: 28, padding: 20 },
  scoreValue: { color: "#fff", fontFamily: font.heavy, fontSize: 52 },
  barRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: "hidden" },
  bar: { height: 6, backgroundColor: colors.tangerine },
  review: { backgroundColor: colors.card, borderRadius: 24, padding: 16, gap: 8 },
  star: { width: 56, height: 56, borderRadius: 18, backgroundColor: colors.card, alignItems: "center", justifyContent: "center" },
  box: { minHeight: 120, textAlignVertical: "top", backgroundColor: colors.card, borderRadius: 24, padding: 16, color: colors.ink, fontSize: 16, fontFamily: font.regular },
});

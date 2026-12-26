// The day plan beside the map: one trip, one day at a time.
import { api, busy, h, input, loading, select, session, submit, toast } from "./core.js";
import { photo } from "./photo.js";

const kilometres = (a, b) => {
  const rad = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
};

export function dayPlan(root, openPlace) {
  let trips = [], tripId = null, view = null, day = 0, latest = 0;

  async function refresh() {
    const mine = ++latest;
    if (!session.user) {
      return paint(h("p text-sm opacity-70", {}, "Sign up to put places into a day by day plan."), h("a btn btn-primary", { href: "#/signup" }, "Sign up"));
    }
    if (!view) paint(loading());
    try {
      const { trips: found } = await api("/trips");
      if (mine !== latest) return; // a newer refresh owns the selection now
      const chosen = found.some((t) => t.id === tripId) ? tripId : found[0]?.id ?? null;
      const next = chosen ? await api(`/trips/${chosen}`) : null;
      if (mine !== latest) return;
      [trips, tripId, view] = [found, chosen, next];
      draw();
    } catch (error) {
      if (mine === latest) paint(h("p text-sm", {}, error.message), h("button btn btn-sm", { type: "button", onclick: refresh }, "Try again"));
    }
  }

  const paint = (...children) => root.replaceChildren(h("h2 text-lg font-bold", {}, "Day plan"), ...children);

  function draw() {
    if (!view) {
      return paint(h("p text-sm opacity-70", {}, "Name your trip, then add places with the plus button."),
        h("form flex flex-col gap-2", { onsubmit: submit(async (v) => {
          ({ id: tripId } = await api("/trips", "POST", { name: v.name, displayName: session.user }));
          await refresh();
        }) }, input({ name: "name", maxLength: 120, required: true, placeholder: "Goa in January", "aria-label": "Trip name" }), h("button btn btn-primary", { type: "submit" }, "Create trip")));
    }
    const change = (control, item, method, data) => busy(control, async () => { await api(`/trips/${tripId}/items/${item.id}`, method, data); await refresh(); });
    const stops = view.items.filter((i) => (i.day ?? 0) === day);
    const days = Math.max(day, ...view.items.map((i) => i.day ?? 0)) + 1;
    const total = stops.slice(1).reduce((n, s, i) => n + kilometres(stops[i], s), 0);
    const trip = select({ "aria-label": "Trip", class: "select-sm" }, trips.map((t) => [t.id, t.name]), tripId);
    trip.addEventListener("change", () => { tripId = trip.value; day = 0; view = null; refresh(); });
    const tab = (label, n, pressed) => h("button btn btn-xs", { type: "button", class: pressed ? "btn-primary" : "btn-outline border-base-300", "aria-pressed": String(pressed), onclick: () => { day = n; draw(); } }, label);
    const small = (label, text, item, data, method = "PATCH") => h("button btn btn-ghost btn-xs", { type: "button", "aria-label": `${label} ${item.name}`, onclick: (e) => change(e.currentTarget, item, method, data) }, text);

    paint(trip,
      h("div flex gap-1 flex-wrap", { role: "group", "aria-label": "Day" },
        Array.from({ length: days }, (_, n) => tab(`Day ${n + 1}`, n, n === day)), days < 14 && tab("+ Day", days, false)),
      stops.length
        ? h("ol flex flex-col gap-3", {}, stops.map((s, n) => {
            const [picture, credit] = photo(s.placeId, s.name, "h-14 w-14");
            const time = input({ type: "time", value: s.time ?? "", "aria-label": `Time for ${s.name}`, class: "input-xs !w-24" });
            time.addEventListener("change", () => change(time, s, "PATCH", { time: time.value || null }));
            return h("li flex gap-2 border-l-2 border-primary pl-2", {}, picture,
              h("div min-w-0 flex-1", {},
                h("button text-left font-semibold text-sm break-words cursor-pointer", { type: "button", onclick: () => openPlace(s.placeId) }, `${n + 1}. ${s.name}`),
                credit,
                h("div flex items-center flex-wrap gap-1", {}, time,
                  n > 0 && small("Move earlier", "Up", s, { move: "up" }), n < stops.length - 1 && small("Move later", "Down", s, { move: "down" }),
                  small("Remove", "Remove", s, undefined, "DELETE"))));
          }))
        : h("p text-sm border-2 border-dashed border-base-300 rounded-box p-4 text-center opacity-70", {}, "Nothing on this day. Add a place with the plus button on a card."),
      stops.length > 0 && h("div mt-auto flex flex-col gap-2", {},
        h("p text-xs opacity-70", {}, `${stops.length} ${stops.length === 1 ? "stop" : "stops"}${stops.length > 1 ? `, ${total.toFixed(1)} km between them in a straight line` : ""}`),
        routes(stops).map(([label, href], i) => h("a btn", { class: i ? "btn-outline btn-sm" : "btn-primary", href, target: "_blank", rel: "noopener noreferrer" }, label))));
  }

  // Google Maps links carry a destination and, on phones, at most three stops on the way:
  // longer days become several links, so no stop is left out.
  const routes = (stops) => {
    const at = (s) => `${s.lat},${s.lng}`;
    return Array.from({ length: Math.ceil(stops.length / 4) }, (_, leg) => {
      const part = stops.slice(leg * 4, leg * 4 + 4);
      const query = new URLSearchParams({ api: "1", destination: at(part.at(-1)) });
      if (part.length > 1) query.set("waypoints", part.slice(0, -1).map(at).join("|"));
      return [leg ? `Continue: stops ${leg * 4 + 1} to ${leg * 4 + part.length}` : "Start the day", `https://www.google.com/maps/dir/?${query}`];
    });
  };

  async function add(placeId) {
    if (!session.user) return void (location.hash = "#/signup");
    if (!tripId) await refresh();
    if (!tripId) return toast("Create a trip in the day plan first", "info");
    const onDay = day; // the day buttons stay usable while this is on its way
    await api(`/trips/${tripId}/items`, "POST", { placeId, day: onDay });
    toast(`Added to day ${onDay + 1}`, "ok");
    await refresh();
  }

  return { refresh, add };
}

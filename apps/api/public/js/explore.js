// The map: search by category, click any place or map label, read about it and act on it.
import * as maplibregl from "/vendor/maplibre-gl.mjs";
import { photo } from "./photo.js";
import { dayPlan } from "./plan.js";
import { $, api, ask, busy, CATEGORIES, day, field, h, icon, loading, select, session, submit, toast } from "./core.js";

maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");

const HOME = { center: [73.8278, 15.4909], zoom: 11 }; // Panaji
const RADIUS = { walk: "2000", bike: "10000", car: "30000", public: "10000" };
let map, pin, markers = [], category = null, latest = 0, opened = 0, searched = 0, asked = null;
let root, top, bottom, detail, list, status, more, filters, plan, planBox;

function build() {
  root = $("#explore");
  const mapBox = h("div h-full w-full", { id: "map", role: "region", "aria-label": "Map. Select a place to read about it." });
  status = h("p text-sm opacity-70", { role: "status" });
  list = h("ol flex flex-col gap-2");
  more = h("button btn btn-sm btn-outline", { type: "button", hidden: true }, "Show more");
  more.addEventListener("click", () => load(Number(more.dataset.offset)));

  const box = h("input", { name: "q", type: "search", minLength: 2, maxLength: 80, required: true, placeholder: "Search a place or town", "aria-label": "Search a place or town" });
  const found = h("div flex flex-col gap-1", { "aria-live": "polite" });
  const finder = h("form flex flex-col gap-2", { role: "search", onsubmit: submit(async ({ q }) => {
    clearTimeout(typing);
    const mine = ++searched;
    found.replaceChildren(loading());
    const { lat, lng } = map.getCenter().wrap();
    try {
      const answer = await api(`/search?${new URLSearchParams({ q, lat, lng })}`);
      if (mine === searched) showFound(found, answer);
    } catch (error) {
      if (mine === searched) found.replaceChildren();
      throw error;
    }
  }) },
    h("div join w-full shadow-lg", {}, h("label input join-item w-full", {}, icon("search"), box), h("button btn btn-primary join-item", { type: "submit" }, "Search")),
    found);
  // listings are suggested as you type; the Search button also looks up towns and addresses
  let typing;
  box.addEventListener("input", () => {
    clearTimeout(typing);
    const mine = ++searched;
    const q = box.value.trim();
    if (q.length < 2) return found.replaceChildren();
    typing = setTimeout(async () => {
      const { lat, lng } = map.getCenter().wrap();
      try {
        const { places } = await api(`/suggest?${new URLSearchParams({ q, lat, lng })}`);
        if (mine === searched) showFound(found, { places, locations: [], typing: true });
      } catch {
        // suggestions are a convenience: the Search button reports problems
      }
    }, 250);
  });

  const check = (name, label) => h("label flex items-center gap-2", {}, h("input checkbox checkbox-sm", { type: "checkbox", name, value: "1" }), label);
  const count = h("span");
  filters = h("form flex flex-col gap-3 bg-base-100 rounded-box shadow-xl p-3 text-sm max-w-md", { hidden: true, "aria-label": "Filters", onsubmit: (e) => { e.preventDefault(); run(); }, onchange: () => {
    const used = [...new FormData(filters)].filter(([key, value]) => key !== "radius" && !["", "recommended"].includes(value)).length;
    count.textContent = used ? ` (${used})` : "";
    run();
  } },
    h("div grid grid-cols-3 gap-2", {},
      field("Distance", select({ name: "radius", class: "select-sm" }, [["2000", "2 km"], ["5000", "5 km"], ["10000", "10 km"], ["30000", "30 km"], ["50000", "50 km"]], RADIUS[session.prefs?.transport] ?? "10000")),
      field("Opening", select({ name: "opening", class: "select-sm" }, [["", "Any"], ["open_now", "Open now"], ["closed_now", "Closed now"], ["open_24h", "Open 24 hours"]])),
      field("Sort by", select({ name: "sort", class: "select-sm" }, [["recommended", "Recommended"], ["nearest", "Nearest"], ["rating", "Top rated"]]))),
    h("div grid grid-cols-2 gap-2", {},
      check("reviewed", "Rated 4 and above"), check("veg", "Vegetarian food"), check("wheelchair", "Wheelchair access"), check("wifi", "Wi-Fi"),
      check("outdoor", "Outdoor seating"), check("phone", "Has a phone number"), check("website", "Has a website")),
    h("p text-xs opacity-60", {}, "Many places do not list these details, so a filter can hide good ones."),
    h("div flex gap-2", {}, h("button btn btn-sm btn-primary", { type: "submit" }, "Search this area"),
      h("button btn btn-sm btn-ghost", { type: "button", onclick: () => { filters.reset(); count.textContent = ""; run(); } }, "Clear")));

  const toggle = h("button btn btn-sm btn-neutral shrink-0", { type: "button", "aria-expanded": "false", onclick: () => {
    filters.hidden = !filters.hidden;
    toggle.setAttribute("aria-expanded", String(!filters.hidden));
  } }, icon("sliders-horizontal", "!w-4 !h-4"), "Filters", count);
  const chips = h("div flex gap-2 overflow-x-auto lg:flex-wrap lg:overflow-visible pb-1", { role: "group", "aria-label": "Looking for" }, toggle,
    Object.entries(CATEGORIES).map(([key, [label]]) =>
      h("button btn btn-sm choice bg-base-100 border-base-300 shrink-0", { type: "button", "data-category": key, "aria-pressed": "false", onclick: () => choose(key) }, label)));

  status = h("p text-sm bg-base-100 rounded-field shadow px-3 py-1 self-start", { role: "status" });
  list = h("ol flex gap-3 items-stretch");
  more = h("button btn btn-outline bg-base-100 shrink-0 self-center", { type: "button", hidden: true }, "Show more");
  more.addEventListener("click", () => load(Number(more.dataset.offset)));

  finder.lastChild.className = "flex flex-col gap-1 bg-base-100 rounded-box shadow-xl max-h-72 overflow-y-auto empty:hidden";
  top = h("div absolute z-20 top-2 left-2 right-2 lg:top-3 lg:left-3 lg:right-[22.5rem] flex flex-col gap-2 pointer-events-none [&>*]:pointer-events-auto", {},
    h("div w-full max-w-md", {}, finder), chips, filters);
  bottom = h("div absolute z-10 bottom-2 left-2 right-2 lg:bottom-6 lg:left-3 lg:right-[22.5rem] flex flex-col gap-2", {},
    status, h("div flex gap-3 overflow-x-auto pb-2", {}, list, more));
  planBox = h("aside absolute z-30 lg:z-10 inset-x-0 bottom-0 max-h-[75%] lg:inset-y-3 lg:left-auto lg:right-3 lg:w-80 lg:max-h-none overflow-y-auto bg-base-100 rounded-box shadow-xl p-4 flex-col gap-3 hidden lg:flex", { "aria-label": "Day plan" });
  const planBody = h("div flex flex-col gap-3 grow");
  planBox.append(h("button btn btn-sm self-end lg:hidden", { type: "button", onclick: () => planBox.classList.add("hidden") }, "Close plan"), planBody);
  plan = dayPlan(planBody, (id) => open(id, true));
  detail = h("div sheet absolute z-40 inset-x-0 bottom-0 max-h-[85%] lg:inset-y-3 lg:right-3 lg:left-auto lg:w-96 lg:max-h-none overflow-y-auto bg-base-100 rounded-box shadow-2xl", { hidden: true, role: "dialog", "aria-label": "Place details" });
  const tools = h("div absolute z-10 top-32 lg:top-3 right-2 lg:right-[21.5rem] flex flex-col gap-2", {},
    h("button btn btn-sm lg:hidden", { type: "button", onclick: () => planBox.classList.remove("hidden") }, "Day plan"),
    h("button btn btn-square btn-sm", { type: "button", title: "World view", "aria-label": "World view", onclick: () => map.flyTo({ center: [30, 20], zoom: 1.4 }) }, icon("globe")),
    h("button btn btn-square btn-sm", { type: "button", title: "Go to Goa", "aria-label": "Go to Goa", onclick: () => map.flyTo(HOME) }, icon("map-pin")),
    h("button btn btn-square btn-sm", { type: "button", title: "Use my location", "aria-label": "Use my location", onclick: locate }, icon("locate-fixed")));
  root.replaceChildren(mapBox, top, bottom, tools, planBox, detail);

  map = new maplibregl.Map({ container: mapBox, ...HOME, style: "https://tiles.openfreemap.org/styles/liberty" });
  // plain raster tiles if the detailed map cannot be fetched
  map.once("error", () => {
    if (!map.isStyleLoaded()) map.setStyle({ version: 8, sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap contributors" } }, layers: [{ id: "osm", type: "raster", source: "osm" }] });
  });
  map.on("click", (e) => mapClick(e).catch((err) => toast(err.message, "bad")));
  map.on("mousemove", (e) => { map.getCanvas().style.cursor = labelAt(e.point) ? "pointer" : ""; });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !detail.hidden && !$("#ask").open) close(); });
}

const labelAt = (point) =>
  map.queryRenderedFeatures([[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]])
    .find((f) => f.layer.type === "symbol" && (f.properties["name:latin"] || f.properties.name_en || f.properties.name));

async function mapClick(e) {
  const f = labelAt(e.point);
  if (!f) return close();
  const name = f.properties.name || f.properties["name:latin"] || f.properties.name_en;
  const [lng, lat] = f.geometry.type === "Point" ? f.geometry.coordinates : e.lngLat.toArray();
  const mine = ++opened; // a later selection or closing the panel makes this answer stale
  let id;
  try {
    ({ id } = await api(`/places/near?${new URLSearchParams({ lat, lng, name: name.slice(0, 120) })}`));
  } catch (error) {
    if (mine === opened) close(); // never leave a half-loaded or out-of-date panel behind
    throw error;
  }
  if (mine !== opened) return;
  if (id) return open(id);
  // a label we have no listing for: a country, a town, or a shop outside the loaded region
  const kind = String(f.properties.class ?? f.sourceLayer ?? "place").replaceAll("_", " ");
  show(
    header(f.properties["name:latin"] || name, kind),
    h("div p-4 flex flex-col gap-3", {},
      h("p text-sm opacity-70", {}, "There is no listing under this name. Full details appear for places in areas that have been loaded."),
      h("div flex gap-2 flex-wrap", {}, directions(lat, lng), h("button btn btn-sm", { type: "button", onclick: () => map.flyTo({ center: [lng, lat], zoom: Math.min(map.getZoom() + 3, 16) }) }, icon("zoom-in"), "Zoom here"))),
  );
}

function showFound(into, { places, locations, locationsUnavailable, typing }) {
  const row = (name, detail, onclick) =>
    h("button btn btn-ghost h-auto justify-start gap-3 py-2 text-left font-normal", { type: "button", onclick },
      h("span min-w-0", {}, h("span block font-semibold break-words", {}, name), h("span block text-xs opacity-60", {}, detail)));
  const heading = (text) => h("h3 text-xs font-bold uppercase opacity-60 px-2 pt-1", {}, text);
  into.replaceChildren(
    ...(places.length ? [heading("Places"), ...places.map((p) => row(p.name, CATEGORIES[p.category]?.[0] ?? "Place", () => { into.replaceChildren(); open(p.id, true); }))] : []),
    ...(locations.length ? [heading("Locations"), ...locations.map((l) => row(l.name, l.detail, () => { into.replaceChildren(); goTo(l); }))] : []),
    ...(!places.length && !locations.length && !locationsUnavailable && !typing ? [h("p text-sm px-2", {}, "Nothing matches. Check the spelling or try a nearby town.")] : []),
    ...(typing ? [h("p text-xs opacity-60 px-2", {}, "Press Search to find towns and addresses.")] : []),
    ...(locationsUnavailable ? [h("p text-sm opacity-70 px-2", {}, "Town and address search is busy. Press Search again in a moment.")] : []),
  );
}

function goTo({ name, lat, lng }) {
  close();
  pin?.remove();
  pin = new maplibregl.Marker({ color: "#c2410c" }).setLngLat([lng, lat]).addTo(map);
  map.stop(); // an animation already running would otherwise end first and be taken for this one
  map.once("moveend", () => (category ? run() : (status.textContent = `Showing ${name}. Pick a category to see what is there.`)));
  map.flyTo({ center: [lng, lat], zoom: 13 });
}

const directions = (lat, lng) =>
  h("a btn btn-sm btn-primary", { href: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: `${lat},${lng}` })}`, target: "_blank", rel: "noopener noreferrer" }, icon("navigation"), "Directions");

const header = (title, sub, id) => {
  const [picture, credit] = id ? photo(id, title, "w-full h-44 !rounded-none") : [null, null];
  return h("div", {}, picture, h("div px-4", {}, credit),
    h("div p-4 pb-0 flex items-start gap-3", {},
      h("div min-w-0 flex-1", {}, h("h2 text-lg font-bold break-words", {}, title), h("p text-sm opacity-70 capitalize", {}, sub)),
      h("button btn btn-sm btn-square btn-ghost", { type: "button", "aria-label": "Close details", onclick: close }, icon("x"))));
};

function show(...children) {
  detail.hidden = false;
  detail.replaceChildren(...children);
  detail.scrollTop = 0;
}

function close() {
  opened++;
  detail.hidden = true;
  if (location.hash.startsWith("#/explore/")) history.replaceState(null, "", "#/explore");
}

const stars = (rating) => h("span inline-flex text-accent", { role: "img", "aria-label": `${rating} out of 5` }, [1, 2, 3, 4, 5].map((n) => icon("star", `!w-4 !h-4 ${n <= Math.round(rating) ? "!fill-current" : ""}`)));

async function open(id, fly = false) {
  const mine = ++opened;
  show(loading());
  let place, own = { saved: false, review: null }, trips = [];
  try {
    place = await api(`/places/${id}`);
    if (session.user) [own, { trips }] = await Promise.all([api(`/me/places/${id}`), api("/trips")]);
  } catch (e) {
    if (mine === opened) show(header("Could not load", ""), h("div p-4", {}, e.message, h("button btn btn-sm ml-2", { type: "button", onclick: () => open(id, fly) }, "Try again")));
    return;
  }
  if (mine !== opened) return;
  if (fly) map.flyTo({ center: [place.lng, place.lat], zoom: 16 });
  const [label] = CATEGORIES[place.category] ?? ["Place"];
  const redraw = () => (mine === opened ? open(id) : null);
  const row = (name, content) => content && h("li flex gap-3 items-start", {}, icon(name, "text-primary mt-0.5"), h("div min-w-0 break-words", {}, content));

  const save = h("button btn btn-sm", { type: "button", class: own.saved ? "btn-secondary" : "btn-outline border-base-300", "aria-pressed": String(own.saved) }, icon("bookmark", own.saved ? "!fill-current" : ""), own.saved ? "Saved" : "Save");
  save.addEventListener("click", () => {
    if (!session.user) return signInFirst();
    busy(save, async () => { await api(`/me/saved/${id}`, own.saved ? "DELETE" : "PUT"); toast(own.saved ? "Removed from saved" : "Saved", "ok"); await redraw(); });
  });

  let add;
  if (session.user && trips.length) {
    add = h("form flex gap-2 items-end", { onsubmit: submit(async (v) => {
      await api(`/trips/${v.trip}/items`, "POST", { placeId: id, day: Number(v.day) });
      toast(`Added to ${trips.find((t) => t.id === v.trip).name}`, "ok");
      await plan.refresh();
    }) },
      field("Add to trip", select({ name: "trip" }, trips.map((t) => [t.id, t.name]))),
      field("Day", select({ name: "day", class: "!w-24" }, Array.from({ length: 14 }, (_, d) => [d, `Day ${d + 1}`]))),
      h("button btn btn-primary", { type: "submit" }, "Add"));
  } else {
    add = h("a btn btn-sm btn-outline border-base-300", { href: session.user ? "#/trips" : "#/signup" }, icon("calendar-plus"), session.user ? "Create a trip to plan this" : "Sign up to plan a trip");
  }

  show(
    header(place.name, label, id),
    h("div p-4 flex flex-col gap-4 stagger", {},
      h("div flex items-center gap-2 flex-wrap text-sm", {},
        place.reviewCount ? [h("strong", {}, place.rating.toFixed(1)), stars(place.rating), h("span opacity-70", {}, `(${place.reviewCount})`)] : h("span opacity-70", {}, "No reviews yet"),
        place.openNow === null ? null : h("span badge", { class: place.openNow ? "badge-success" : "badge-error" }, place.openNow ? "Open now" : "Closed now")),
      h("div flex gap-2 flex-wrap", {},
        directions(place.lat, place.lng), save,
        place.phone && h("a btn btn-sm btn-outline border-base-300", { href: `tel:${place.phone.replace(/[^+\d]/g, "")}` }, icon("phone"), "Call"),
        place.website && h("a btn btn-sm btn-outline border-base-300", { href: place.website, target: "_blank", rel: "noopener noreferrer nofollow" }, icon("external-link"), "Website"),
        h("button btn btn-sm btn-outline border-base-300", { type: "button", onclick: () => busy(save, async () => {
          await navigator.clipboard.writeText(`${location.origin}/#/explore/${id}`);
          toast("Link copied", "ok");
        }) }, icon("share-2"), "Share")),
      add,
      place.description && h("p", {}, place.description),
      h("ul flex flex-col gap-2 text-sm", {},
        row("map-pin", place.address ?? `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`),
        row("clock", place.hours ?? "Opening hours not listed"),
        row("phone", place.phone),
        row("globe", place.website && h("a link", { href: place.website, target: "_blank", rel: "noopener noreferrer nofollow" }, new URL(place.website).hostname)),
        place.details.map(([name, value]) => row("info", `${name}: ${value}`))),
      reviewSection(id, place, own.review, redraw),
      h("p text-xs opacity-50", {}, "Place data © OpenStreetMap contributors. Reviews are written by Trailmate users.")),
  );
}

function reviewSection(id, place, mine, redraw) {
  let rating = mine?.rating ?? 0;
  const picker = h("div flex", { role: "group", "aria-label": "Your rating" });
  const paint = () => picker.replaceChildren(...[1, 2, 3, 4, 5].map((n) =>
    h("button btn btn-ghost btn-sm btn-square text-accent", { type: "button", "aria-label": `${n} star${n > 1 ? "s" : ""}`, "aria-pressed": String(n === rating), onclick: () => { rating = n; paint(); picker.children[n - 1].focus(); } }, icon("star", n <= rating ? "!fill-current" : ""))));
  paint();
  const form = session.user
    ? h("form flex flex-col gap-2", { onsubmit: submit(async (v) => {
        if (!rating) throw new Error("Pick a star rating first");
        await api(`/me/places/${id}/review`, "PUT", { rating, body: v.body });
        toast("Review posted", "ok");
        await redraw();
      }) },
        picker,
        h("textarea textarea w-full", { name: "body", maxLength: 2000, rows: 2, placeholder: "What was it like?", "aria-label": "Your review", value: mine?.body ?? "" }),
        h("div flex gap-2", {},
          h("button btn btn-sm btn-primary", { type: "submit" }, mine ? "Update review" : "Post review"),
          mine && h("button btn btn-sm btn-ghost", { type: "button", onclick: async (e) => {
            const control = e.currentTarget;
            if (await ask("Delete your review?", "It is removed for everyone.", "Delete review")) busy(control, async () => { await api(`/me/places/${id}/review`, "DELETE"); await redraw(); });
          } }, "Delete")))
    : h("a link link-primary text-sm", { href: "#/signin" }, "Sign in to write a review");
  return h("div flex flex-col gap-3 border-t border-base-300 pt-3", {},
    h("h3 font-semibold", {}, "Reviews"),
    !place.reviews.length && h("p text-sm opacity-70", {}, "No Trailmate user has reviewed this yet. Reviews start empty and grow as people visit."),
    h("a link link-primary text-sm", { href: `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: `${place.name} ${place.lat},${place.lng}` })}`, target: "_blank", rel: "noopener noreferrer" }, "See reviews on Google Maps"),
    form,
    place.reviews.map((r) => h("div text-sm", {}, h("div flex items-center gap-2", {}, h("strong", {}, r.author), stars(r.rating), h("span opacity-60", {}, day(r.at))), r.body && h("p", {}, r.body), session.user && reportControl(r.id))));
}

function reportControl(reviewId) {
  const pick = select({ "aria-label": "Why report this review", class: "select-xs !w-44" },
    [["", "Report this review"], ["spam", "Spam or advertising"], ["abuse", "Abusive"], ["false", "Not true"], ["personal", "Shares personal details"]]);
  pick.addEventListener("change", () => pick.value && busy(pick, async () => {
    await api(`/me/reviews/${reviewId}/report`, "POST", { reason: pick.value });
    toast("Thank you. It will be checked.", "ok");
    pick.replaceWith(h("small opacity-60", {}, "Reported"));
  }));
  return pick;
}

function signInFirst() {
  toast("Sign in to save places", "info");
  location.hash = "#/signin";
}

function choose(key) {
  category = key;
  for (const b of top.querySelectorAll("[data-category]")) b.setAttribute("aria-pressed", String(b.dataset.category === key));
  close();
  run();
}

function run() {
  if (!category) return choose("attraction");
  const { lat, lng } = map.getCenter().wrap();
  const { opening, ...chosen } = Object.fromEntries(new FormData(filters));
  asked = { ...chosen, ...(opening ? { [opening]: "1" } : {}), category, lat, lng };
  if (category !== "restaurant") delete asked.veg;
  return load();
}

async function load(offset = 0) {
  const mine = ++latest;
  more.hidden = true;
  status.textContent = "Searching…";
  if (!offset) {
    markers.forEach((m) => m.remove());
    markers = [];
    list.replaceChildren();
  }
  try {
    const { places, total, nextOffset } = await api(`/discover?${new URLSearchParams({ ...asked, offset })}`);
    if (mine !== latest) return;
    for (const p of places) {
      const marker = new maplibregl.Marker({ color: "#1f6f46" }).setLngLat([p.lng, p.lat]).addTo(map);
      marker.getElement().setAttribute("aria-label", p.name);
      marker.getElement().addEventListener("click", (e) => { e.stopPropagation(); open(p.id, true); });
      markers.push(marker);
      const [picture, credit] = photo(p.id, p.name, "w-full h-28", p.photo);
      const add = h("button btn btn-sm btn-square btn-outline border-base-300 shrink-0", { type: "button", "aria-label": `Add ${p.name} to the day plan` }, icon("plus"));
      add.addEventListener("click", () => busy(add, () => plan.add(p.id)));
      list.append(h("li view lift w-56 shrink-0 flex flex-col gap-1 bg-base-100 border border-base-300 rounded-box shadow-lg p-2", {},
        h("button text-left flex flex-col gap-1 cursor-pointer", { type: "button", onclick: () => open(p.id, true) },
          picture,
          h("span font-semibold text-sm line-clamp-2", {}, p.name),
          h("span text-xs opacity-70", {}, `${(p.distanceM / 1000).toFixed(1)} km away${p.openNow === null ? "" : p.openNow ? ", open now" : ", closed now"}`)),
        h("div mt-auto flex items-center justify-between gap-2", {},
          p.reviewCount > 0 ? h("span flex items-center gap-1 text-xs", {}, stars(p.rating), `(${p.reviewCount})`) : h("span text-xs opacity-60", {}, "No reviews yet"),
          add),
        credit));
    }
    status.textContent = total ? `Showing ${offset + places.length} of ${total === 500 ? "500 or more" : total}` : "No places found here. Try a wider distance or clear a filter. If nothing shows at any distance, this area may not be loaded yet.";
    more.hidden = nextOffset === null;
    more.dataset.offset = String(nextOffset);
  } catch (error) {
    if (mine !== latest) return;
    status.replaceChildren(error.message, h("button btn btn-xs ml-2", { type: "button", onclick: () => load(offset) }, "Try again"));
  }
}

function locate() {
  if (!navigator.geolocation) return toast("This browser cannot share your location. Move the map instead.", "bad");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { map.jumpTo({ center: [coords.longitude, coords.latitude], zoom: 13 }); run(); },
    () => toast("Location is off or blocked. Move the map to where you are and search.", "bad"),
    { timeout: 10000, maximumAge: 60000 },
  );
}

let shownFor; // rebuild after sign-in or sign-out, so no one sees another person's buttons
/** Two accounts can share a name, so a change of account is told, not guessed from it. */
export const forgetExplore = () => (shownFor = undefined);
export function explore(placeId, wanted) {
  $("#explore").hidden = false;
  if (!map || shownFor !== session.user) {
    // answers still on the way belong to whoever was here before
    opened++;
    latest++;
    searched++;
    map?.remove();
    markers = [];
    category = null;
    shownFor = session.user;
    build();
    if (!list.childElementCount) status.textContent = "Pick a category, or select any name on the map.";
  }
  map.resize();
  // the panels cover part of the map: keep pins and the search centre in the part still visible
  map.setPadding(innerWidth < 1024 ? { top: 110, right: 0, left: 0, bottom: 240 } : { top: 110, right: 332, bottom: 250, left: 0 });
  plan.refresh();
  if (wanted && CATEGORIES[wanted]) choose(wanted);
  if (placeId) open(placeId, true);
}

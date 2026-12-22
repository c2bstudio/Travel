import * as maplibregl from "/vendor/maplibre-gl.mjs";
import { passwordProblem, passwordStrength } from "/password.js";

maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "LKR"]; // same list as packages/shared/src/fx.ts
const $ = (s) => document.querySelector(s);
const say = (text) => { $("#message").textContent = text; };
// textContent only: place and member names come from other people.
const el = (tag, text, props = {}) => Object.assign(document.createElement(tag), { textContent: text, ...props });
const fill = (list, items, empty) => $(list).replaceChildren(...(items.length ? items : [el("li", empty)]));
const money = (minor) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(minor / 100);
/** "12.50" to 1250 without floating point; null when it is not an amount. */
const minor = (text) => {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
};

async function api(path, method = "GET", data) {
  let res;
  try {
    res = await fetch(`/v1${path}`, {
      method,
      headers: data ? { "content-type": "application/json" } : {},
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error("Cannot reach the server");
  }
  if (res.status === 204) return null;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(json?.title ?? "Something went wrong"), { status: res.status });
  return json;
}

/** Runs an action, shows its error, and stops double submits. */
function on(selector, event, action) {
  $(selector).addEventListener(event, async (e) => {
    e.preventDefault();
    const buttons = [...e.currentTarget.querySelectorAll("button")];
    const target = e.currentTarget, submitter = e.submitter;
    buttons.forEach((b) => (b.disabled = true));
    say("");
    try {
      await action(target, submitter);
    } catch (error) {
      say(error.message);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  });
}
const values = (form) => Object.fromEntries(new FormData(form));

// ---------- discover ----------
const map = new maplibregl.Map({
  container: "map",
  center: [73.8278, 15.4909], // Panaji
  zoom: 11,
  style: {
    version: 8,
    sources: { osm: { type: "raster", tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap contributors" } },
    layers: [{ id: "osm", type: "raster", source: "osm" }],
  },
});
map.addControl(new maplibregl.NavigationControl());
let markers = [];
let tripId = null;

const search = $("#search");
let category = "attraction";
let latest = 0; // a slow old answer must never replace a newer one
let asked = null; // the query on screen, so "Show more" and "Try again" repeat it exactly

function placeItem(p, number) {
  const marker = new maplibregl.Marker().setLngLat([p.lng, p.lat]).setPopup(new maplibregl.Popup().setText(`${number}. ${p.name}`)).addTo(map);
  markers.push(marker);
  const show = el("button", p.name, { type: "button" });
  show.addEventListener("click", () => {
    map.flyTo({ center: [p.lng, p.lat], zoom: 15 });
    if (!marker.getPopup().isOpen()) marker.togglePopup();
  });
  const add = el("button", "Add to trip", { type: "button", ariaLabel: `Add ${p.name} to trip` });
  add.addEventListener("click", async () => {
    if (!tripId) return say("Open a trip under Trips first");
    add.disabled = true;
    try { await api(`/trips/${tripId}/items`, "POST", { placeId: p.id, day: 0 }); say(`Added ${p.name}`); } catch (e) { say(e.message); }
    add.disabled = false;
  });
  const li = el("li", "");
  li.append(show, " ", add, el("small", p.why));
  if (p.hours) li.append(el("small", `${p.openNow === null ? "Hours" : p.openNow ? "Open now" : "Closed now"}: ${p.hours}`));
  const links = el("small", "");
  links.append(el("a", "Directions", { href: `https://www.openstreetmap.org/directions?${new URLSearchParams({ to: `${p.lat},${p.lng}` })}`, target: "_blank", rel: "noopener noreferrer", ariaLabel: `Directions to ${p.name} (opens in a new tab)` }));
  if (p.phone) links.append(" · ", el("a", p.phone, { href: `tel:${p.phone.replace(/[^+\d]/g, "")}` }));
  if (p.vegetarian) links.append(" · Vegetarian");
  li.append(links);
  return li;
}

async function load(offset = 0) {
  const mine = ++latest;
  const status = $("#result-status");
  for (const id of ["#more", "#widen", "#retry"]) $(id).hidden = true;
  $("#results").setAttribute("aria-busy", "true");
  status.textContent = "Searching…";
  if (!offset) {
    markers.forEach((m) => m.remove());
    markers = [];
    $("#results").replaceChildren();
  }
  try {
    const { places, total, nextOffset } = await api(`/discover?${new URLSearchParams({ ...asked, offset })}`);
    if (mine !== latest) return;
    $("#results").append(...places.map((p, i) => placeItem(p, offset + i + 1)));
    const shown = offset + places.length;
    status.textContent = total ? `Showing ${shown} of ${total === 500 ? "500 or more" : total}` : "Nothing found here. Move the map, widen the distance or clear a filter.";
    $("#more").hidden = nextOffset === null;
    $("#more").dataset.offset = String(nextOffset);
    $("#widen").hidden = total > 0 || asked.radius === "30000";
  } catch (error) {
    if (mine !== latest) return;
    status.textContent = error.message;
    $("#retry").hidden = false;
    $("#retry").dataset.offset = String(offset);
  }
  $("#results").setAttribute("aria-busy", "false");
}

function runSearch() {
  const { lat, lng } = map.getCenter().wrap();
  asked = { ...values(search), category, lat, lng };
  say("");
  return load();
}

search.addEventListener("submit", (e) => { e.preventDefault(); runSearch(); });
search.querySelectorAll("[data-category]").forEach((chip) => chip.addEventListener("click", () => {
  category = chip.dataset.category;
  for (const c of search.querySelectorAll("[data-category]")) c.setAttribute("aria-pressed", String(c === chip));
  $("#veg-filter").hidden = category !== "restaurant";
  if (category !== "restaurant") search.elements.veg.checked = false;
  runSearch();
}));
search.querySelectorAll("select, input[type=checkbox]").forEach((f) => f.addEventListener("change", runSearch));
$("#more").addEventListener("click", () => load(Number($("#more").dataset.offset)));
$("#retry").addEventListener("click", () => load(Number($("#retry").dataset.offset)));
$("#widen").addEventListener("click", () => { search.elements.radius.value = "30000"; runSearch(); });
$("#near-me").addEventListener("click", () => {
  if (!navigator.geolocation) return say("This browser cannot share your location. Move the map instead.");
  $("#near-me").disabled = true;
  say("Finding you…");
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      $("#near-me").disabled = false;
      map.jumpTo({ center: [coords.longitude, coords.latitude], zoom: 13 });
      runSearch();
    },
    () => {
      $("#near-me").disabled = false;
      say("Location is off or blocked. Move the map to where you are and search.");
    },
    { timeout: 10000, maximumAge: 60000 },
  );
});

// ---------- trips ----------
document.querySelectorAll("nav button").forEach((button) =>
  button.addEventListener("click", () => {
    for (const b of document.querySelectorAll("nav button")) b.setAttribute("aria-pressed", String(b === button));
    $("#discover").hidden = button.dataset.view !== "discover";
    $("#trips").hidden = button.dataset.view !== "trips";
    if (button.dataset.view === "discover") map.resize();
  }),
);

async function signedIn(name) {
  $("#who").textContent = name;
  $("#signed-out").hidden = true;
  $("#signed-in").hidden = false;
  await loadTrips();
}

function signedOut() {
  wanted++;
  current = null;
  tripId = null;
  $("#signed-out").hidden = false;
  $("#signed-in").hidden = true;
  $("#trip").hidden = true;
}

async function loadTrips() {
  const { trips } = await api("/trips");
  fill("#trip-list", trips.map((t) => {
    const li = el("li", "");
    const open = el("button", t.name, { type: "button" });
    open.addEventListener("click", () => openTrip(t.id).catch((e) => say(e.message)));
    li.append(open);
    return li;
  }), "No trips yet");
}

let current = null;
let wanted = 0; // only the newest request may draw

async function openTrip(id) {
  const mine = ++wanted;
  const t = await api(`/trips/${id}`);
  if (mine !== wanted) return;
  const sameTrip = current?.trip.id === id;
  if (!sameTrip) {
    $("#expense").reset();
    $("#split-people").replaceChildren();
  }
  const paidBy = sameTrip ? $("#expense select[name=paidBy]").value : t.me;
  tripId = id;
  current = t;
  const nameOf = Object.fromEntries(t.members.map((m) => [m.id, m.name]));
  $("#trip").hidden = false;
  $("#trip-name").textContent = t.trip.name;
  $("#invite-code").textContent = "";
  const isOwner = t.members.some((m) => m.id === t.me && m.role === "owner");
  for (const s of ["#rename", "#delete-trip", "#invite-row", "#guest"]) $(s).hidden = !isOwner;
  $("#leave-trip").hidden = isOwner;
  if (!sameTrip) $("#rename").elements.name.value = t.trip.name;
  // redraw only if this trip is still the one on screen when the save comes back
  const redraw = async () => { if (tripId === id) await openTrip(id); };
  /** A button that changes the trip, then redraws it. */
  const change = (text, label, path, method, data, ask) => {
    const button = el("button", text, { type: "button", ariaLabel: label });
    button.addEventListener("click", async () => {
      if (ask && !confirm(ask)) return;
      button.disabled = true;
      try { await api(`/trips/${id}${path}`, method, data); await redraw(); }
      catch (e) { say(e.message); button.disabled = false; }
    });
    return button;
  };
  fill("#members", t.members.map((m) => {
    const li = el("li", `${m.name}${m.role === "member" ? "" : ` (${m.role})`} `);
    if (isOwner && m.id !== t.me) li.append(change("Remove", `Remove ${m.name}`, `/members/${m.id}`, "DELETE", undefined, `Remove ${m.name} from this trip?`));
    return li;
  }), "No one yet");
  fill("#items", t.items.map((i, n) => {
    const li = el("li", `${i.name} (${i.category}) `);
    const day = el("select", "", { ariaLabel: `Day for ${i.name}` });
    day.append(...Array.from({ length: Math.max(14, (i.day ?? 0) + 1) }, (_, d) => el("option", `Day ${d + 1}`, { value: d, selected: d === (i.day ?? 0) })));
    day.addEventListener("change", async () => {
      day.disabled = true; // a second choice must not overtake the first
      try { await api(`/trips/${id}/items/${i.id}`, "PATCH", { day: Number(day.value) }); await redraw(); }
      catch (e) { say(e.message); day.disabled = false; }
    });
    li.append(day);
    if (t.items[n - 1]?.day === i.day) li.append(change("Up", `Move ${i.name} earlier`, `/items/${i.id}`, "PATCH", { move: "up" }));
    if (t.items[n + 1]?.day === i.day) li.append(change("Down", `Move ${i.name} later`, `/items/${i.id}`, "PATCH", { move: "down" }));
    li.append(change("Remove", `Remove ${i.name} from the plan`, `/items/${i.id}`, "DELETE"));
    return li;
  }), "Add places from Discover");
  $("#expense select[name=paidBy]").replaceChildren(...t.members.map((m) => el("option", m.name, { value: m.id, selected: m.id === paidBy })));
  drawSplit();
  const who = (m) => nameOf[m] ?? "Someone";
  fill("#expenses", t.expenses.map((x) => {
    const paid = x.currency === "INR" ? money(x.amount) : `${x.currency} ${(x.originalAmount / 100).toFixed(2)} at ${x.rate} (${money(x.amount)})`;
    const li = el("li", `${x.title}: ${paid}, paid by ${who(x.paidBy)} `, { className: x.voided ? "voided" : "" });
    if (!x.voided) {
      const cancel = el("button", "Void", { type: "button", ariaLabel: `Void ${x.title}` });
      cancel.addEventListener("click", async () => {
        if (!confirm(`Void "${x.title}"? It stays in the list, crossed out.`)) return;
        try { await api(`/trips/${id}/expenses/${x.id}/void`, "POST", {}); await openTrip(id); } catch (e) { say(e.message); }
      });
      li.append(cancel);
    }
    li.append(el("small", `Shares: ${Object.entries(x.shares ?? {}).map(([m, n]) => `${who(m)} ${money(n)}`).join(", ")}`));
    return li;
  }), "No expenses yet");
  fill("#payments", t.payments.map((p) => el("li", `${who(p.from)} paid ${who(p.to)} ${money(p.amount)} on ${new Date(p.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`)), "No payments yet");
  fill("#balances", t.members.map((m) => {
    const n = t.balances[m.id] ?? 0;
    return el("li", `${m.name}: ${n === 0 ? "settled" : n > 0 ? `is owed ${money(n)}` : `owes ${money(-n)}`}`);
  }), "No one yet");
  fill("#transfers", t.transfers.map((x) => {
    const li = el("li", `${nameOf[x.from]} pays ${nameOf[x.to]} ${money(x.amount)} `);
    const upi = t.members.find((m) => m.id === x.to)?.upi;
    if (upi) li.append(el("a", "Pay by UPI", { href: `upi://pay?${new URLSearchParams({ pa: upi, am: (x.amount / 100).toFixed(2), cu: "INR", tn: "Trailmate" })}` }), " ");
    const paid = el("button", "Mark as paid", { type: "button" });
    const settlementId = crypto.randomUUID(); // same id on retry, so a double tap records once
    paid.addEventListener("click", async () => {
      paid.disabled = true;
      try { await api(`/trips/${id}/settlements`, "POST", { id: settlementId, from: x.from, to: x.to, amount: x.amount }); await openTrip(id); }
      catch (e) { say(e.message); paid.disabled = false; }
    });
    li.append(paid);
    return li;
  }), "Everyone is settled");
}

function drawSplit() {
  const mode = $("#expense select[name=mode]").value;
  // keep what the person already ticked and typed when the trip refreshes
  const draft = new Map([...document.querySelectorAll("#split-people .person")].map((row) => {
    const [tick, field] = row.querySelectorAll("input");
    return [tick.value, { checked: tick.checked, mode: row.dataset.mode, value: field?.value }];
  }));
  $("#split-people").replaceChildren(...(current?.members ?? []).map((m) => {
    const row = el("label", "", { className: "person" });
    row.dataset.mode = mode;
    const before = draft.get(m.id);
    const tick = el("input", "", { type: "checkbox", checked: before?.checked ?? true, value: m.id });
    row.append(tick, m.name);
    if (mode !== "equal") {
      row.append(el("input", "", { type: "text", inputMode: "decimal", ariaLabel: `${mode} for ${m.name}`, value: before?.mode === mode ? before.value : mode === "shares" ? "1" : "" }));
    }
    return row;
  }));
}
$("#expense select[name=mode]").addEventListener("change", drawSplit);

function readSplit(mode) {
  const rows = [...document.querySelectorAll("#split-people .person")].filter((r) => r.querySelector("[type=checkbox]").checked);
  if (!rows.length) throw new Error("Pick at least one person");
  if (mode === "equal") return { mode, members: rows.map((r) => r.querySelector("input").value) };
  const entries = rows.map((r) => {
    const [tick, field] = r.querySelectorAll("input");
    // percent is sent as basis points and exact amounts as paise: both are "value times 100"
    const value = mode === "shares" ? (/^\d{1,6}$/.test(field.value.trim()) ? Number(field.value) : null) : minor(field.value);
    if (value === null) throw new Error("Fill a number for every ticked person");
    return [tick.value, value];
  });
  const map_ = Object.fromEntries(entries);
  return mode === "shares" ? { mode, weights: map_ } : mode === "percent" ? { mode, basisPoints: map_ } : { mode, amounts: map_ };
}

const currency = $("#expense select[name=currency]");
currency.replaceChildren(...CURRENCIES.map((c) => el("option", c, { value: c, defaultSelected: c === "INR" })));
function drawRate() {
  $("#rate-field").hidden = currency.value === "INR";
  $("#rate-of").textContent = currency.value;
}
currency.addEventListener("change", () => { $("#expense").elements.rate.value = ""; drawRate(); });
$("#expense").addEventListener("reset", () => setTimeout(drawRate));

let expenseId = crypto.randomUUID(); // kept until saved, so a retry cannot add the bill twice
on("#expense", "submit", async (form) => {
  const f = values(form);
  const amount = minor(f.amount);
  if (!amount) throw new Error("Enter an amount like 250 or 250.50");
  const foreign = f.currency !== "INR";
  if (foreign && !(Number(f.rate) > 0 && /^\d{1,6}(\.\d{1,8})?$/.test(f.rate.trim()))) throw new Error("Enter the exchange rate, like 83.25");
  try {
    await api(`/trips/${tripId}/expenses`, "POST", { id: expenseId, title: f.title, amount, paidBy: f.paidBy, split: readSplit(f.mode), currency: f.currency, ...(foreign ? { rate: f.rate.trim() } : {}) });
  } catch (e) {
    if (e.status !== 409) throw e;
    expenseId = crypto.randomUUID();
    await openTrip(tripId);
    throw new Error("An earlier version of this bill was already saved. Check the list before saving again.", { cause: e });
  }
  expenseId = crypto.randomUUID();
  // clear the bill, keep who paid and how it was split for the next one
  form.elements.title.value = "";
  form.elements.amount.value = "";
  await openTrip(tripId);
});

// ---------- sign in, sign up, password reset ----------
const linkParams = new URLSearchParams(location.search);
let verifyToken = linkParams.get("verify");
let resetToken = linkParams.get("reset");
if (verifyToken || resetToken) history.replaceState(null, "", "/"); // keep one-time tokens out of history

const MODES = {
  signin: { title: "Sign in", button: "Sign in", fields: ["email", "password"], links: ["signup", "forgot"] },
  signup: { title: "Create an account", button: "Create account", fields: ["name", "email", "password"], links: ["signin"], fresh: true },
  forgot: { title: "Forgot password", button: "Send reset link", fields: ["email"], links: ["signin"], intro: "Enter your email. We will send a link to set a new password." },
  verify: { title: "Confirm your account", button: "Confirm and sign in", fields: ["email", "password"], links: ["signin"], intro: "Enter the email and password you signed up with." },
  reset: { title: "Set a new password", button: "Change password", fields: ["password"], links: ["signin"], intro: "This signs you out on every device.", fresh: true },
};
let mode = "signin";
const auth = $("#auth");

function fieldError(name, text) {
  $(`#e-${name}`).textContent = text;
  auth.elements[name].setAttribute("aria-invalid", String(Boolean(text)));
  if (text) auth.elements[name].setAttribute("aria-describedby", `e-${name}`);
  else auth.elements[name].removeAttribute("aria-describedby");
}

function drawStrength() {
  const { password, email, name } = auth.elements;
  const level = passwordStrength(password.value, email.value, name.value);
  $("#strength").dataset.level = level;
  $("#strength-text").textContent = level ? `Strength: ${level}` : "";
}

function setPasswordVisible(visible) {
  auth.elements.password.type = visible ? "text" : "password";
  $("#reveal").textContent = visible ? "Hide" : "Show";
  $("#reveal").setAttribute("aria-pressed", String(visible));
}

function setMode(next) {
  mode = next;
  const m = MODES[mode];
  $("#auth-title").textContent = m.title;
  $("#auth-submit").textContent = m.button;
  $("#auth-intro").textContent = m.intro ?? "";
  $("#auth-intro").hidden = !m.intro;
  for (const box of auth.querySelectorAll(".field")) box.hidden = !m.fields.includes(box.dataset.field);
  for (const link of auth.querySelectorAll(".link")) link.hidden = !m.links.includes(link.dataset.mode);
  for (const name of ["name", "email", "password"]) fieldError(name, "");
  auth.elements.password.value = "";
  auth.elements.password.autocomplete = m.fresh ? "new-password" : "current-password";
  setPasswordVisible(false);
  $("#strength").hidden = !m.fresh;
  drawStrength();
  say("");
}
auth.querySelectorAll(".link").forEach((b) => b.addEventListener("click", () => {
  setMode(b.dataset.mode);
  auth.querySelector(".field:not([hidden]) input").focus();
}));
$("#reveal").addEventListener("click", () => setPasswordVisible(auth.elements.password.type === "password"));
auth.addEventListener("input", (e) => {
  if (MODES[mode].fields.includes(e.target.name)) fieldError(e.target.name, "");
  drawStrength();
});

/** Shows every problem next to its field. For sign-in only "is it filled", so nothing hints at which part is wrong. */
function formOk({ name, email, password }) {
  const { fields, fresh } = MODES[mode];
  const found = {
    name: name.trim() ? "" : "Enter your name",
    email: !email.trim() ? "Enter your email" : mode === "signin" || mode === "verify" || auth.elements.email.validity.valid ? "" : "Enter a valid email, like name@example.com",
    password: !password ? "Enter your password" : fresh ? passwordProblem(password, email, name) : "",
  };
  for (const field of fields) fieldError(field, found[field]);
  const bad = fields.find((field) => found[field]);
  if (bad) auth.elements[bad].focus();
  return !bad;
}

on("#auth", "submit", async () => {
  const input = values(auth);
  if (!formOk(input)) return;
  const { email, password, name } = input;
  if (mode === "signup" || mode === "forgot") {
    const { message } = mode === "signup"
      ? await api("/auth/signup", "POST", { email, password, name })
      : await api("/auth/forgot", "POST", { email });
    setMode("signin");
    return say(message);
  }
  if (mode === "reset") {
    const { message } = await api("/auth/reset", "POST", { token: resetToken, password });
    resetToken = null;
    signedOut();
    setMode("signin");
    return say(message);
  }
  let me;
  if (mode === "verify") {
    try {
      me = await api("/auth/verify", "POST", { token: verifyToken, password });
    } catch (e) {
      if (e.status !== 401) throw e;
      // the link may already have been used: a normal sign-in covers that
      me = await api("/auth/login", "POST", { email, password }).catch(() => { throw e; });
    }
    verifyToken = null;
  } else {
    me = await api("/auth/login", "POST", { email, password });
  }
  auth.reset();
  setMode("signin");
  await signedIn(me.name);
});
$("#logout").addEventListener("click", async () => {
  try { await api("/auth/logout", "POST", {}); signedOut(); } catch (e) { say(e.message); }
});
on("#new-trip", "submit", async (form) => {
  const { id } = await api("/trips", "POST", { name: values(form).name, displayName: $("#who").textContent });
  form.reset();
  await loadTrips();
  await openTrip(id);
});
on("#join", "submit", async (form) => {
  const { id } = await api("/join", "POST", { token: values(form).token.trim(), displayName: $("#who").textContent });
  form.reset();
  await loadTrips();
  await openTrip(id);
});
on("#guest", "submit", async (form) => {
  await api(`/trips/${tripId}/guests`, "POST", values(form));
  form.reset();
  await openTrip(tripId);
});
on("#upi", "submit", async (form) => {
  await api(`/trips/${tripId}/upi`, "PUT", values(form));
  await openTrip(tripId);
});
on("#rename", "submit", async (form) => {
  const id = tripId;
  await api(`/trips/${id}`, "PATCH", { name: values(form).name });
  await loadTrips();
  if (tripId === id) await openTrip(id);
});

function closeTrip(message) {
  wanted++;
  current = null;
  tripId = null;
  $("#trip").hidden = true;
  say(message);
}

async function leave(path, ask, done) {
  if (!confirm(ask)) return;
  const id = tripId;
  try {
    await api(path, "DELETE");
    if (tripId === id) closeTrip(done);
    await loadTrips();
  } catch (e) {
    say(e.message);
  }
}
$("#delete-trip").addEventListener("click", () => leave(`/trips/${tripId}`, `Delete "${current.trip.name}" for everyone, with all its bills? This cannot be undone.`, "Trip deleted"));
$("#leave-trip").addEventListener("click", () => leave(`/trips/${tripId}/members/${current.me}`, `Leave "${current.trip.name}"?`, "You left the trip"));

// ---------- account ----------
$("#change-password").elements.password.addEventListener("input", (e) => {
  const level = passwordStrength(e.target.value, "", $("#who").textContent);
  $("#change-strength").textContent = level ? `Strength: ${level}` : "";
});
on("#change-password", "submit", async (form) => {
  const { current: old, password } = values(form);
  const why = passwordProblem(password, "", $("#who").textContent);
  if (why) throw new Error(why);
  await api("/account/password", "POST", { current: old, password });
  form.reset();
  $("#change-strength").textContent = "";
  say("Password changed. Other devices were signed out.");
});
function gone(message) {
  closeTrip("");
  for (const form of document.querySelectorAll("#account form")) form.reset();
  $("#account").open = false;
  signedOut();
  say(message);
}
$("#logout-all").addEventListener("click", async () => {
  if (!confirm("Sign out on every device, including this one?")) return;
  try { await api("/account/sign-out-everywhere", "POST", {}); gone("Signed out everywhere"); } catch (e) { say(e.message); }
});
on("#delete-account", "submit", async (form) => {
  if (!confirm("Delete your account for good? Trips only you use are deleted.")) return;
  await api("/account/delete", "POST", { password: values(form).password });
  gone("Your account was deleted");
});

$("#invite").addEventListener("click", async () => {
  try {
    const id = tripId;
    const choice = $("#invite-minutes").selectedOptions[0];
    const minutes = Number(choice.value), lasts = choice.textContent; // as sent, even if changed while waiting
    const { token } = await api(`/trips/${id}/invite`, "POST", { minutes });
    if (tripId !== id) return;
    $("#invite-code").textContent = `Send this code to one friend (works once, ${lasts}): ${token}`;
  } catch (e) {
    say(e.message);
  }
});

setMode(resetToken ? "reset" : verifyToken ? "verify" : "signin");
if (resetToken || verifyToken) document.querySelector('nav button[data-view="trips"]').click();
// a reset link must show its form even when this browser is still signed in
if (!resetToken) api("/auth/me").then((me) => signedIn(me.name)).catch((e) => { if (e.status !== 401) say(e.message); });

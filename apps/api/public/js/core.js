export const $ = (s, root = document) => root.querySelector(s);

/**
 * h("button btn", { onclick }, "Save"). Text always goes in as text nodes: place names, reviews and
 * member names are written by other people.
 */
export function h(spec, props = {}, ...children) {
  // spaces, not dots, between classes: the stylesheet builder has to see each name on its own
  const [tag, ...classes] = spec.split(" ");
  const node = document.createElement(tag || "div");
  if (classes.length) node.className = classes.join(" ");
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "class") node.className += ` ${value}`;
    else if (key in node && key !== "list" && key !== "form") node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export function icon(name, extra = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", `icon ${extra}`);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", `/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

export const CATEGORIES = {
  attraction: ["Attractions", "landmark"],
  restaurant: ["Food", "utensils"],
  stay: ["Stays", "bed-double"],
  cottage: ["Cottages", "house"],
  viewpoint: ["Viewpoints", "binoculars"],
  petrol: ["Petrol", "fuel"],
  ev_charging: ["EV charging", "plug-zap"],
  hospital: ["Hospitals", "hospital"],
  pharmacy: ["Pharmacies", "pill"],
  atm: ["ATMs", "banknote"],
};

export const money = (minor) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(minor / 100);
/** "12.50" to 1250 without floating point; null when it is not an amount. */
export const toMinor = (text) => {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text.trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
};
export const day = (at) => new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export const session = { user: null };

export async function api(path, method = "GET", data) {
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

export function toast(text, kind = "info") {
  if (!text) return;
  const note = h("div alert view shadow-lg", { class: { info: "alert-info", ok: "alert-success", bad: "alert-error" }[kind] }, text);
  $("#toasts").replaceChildren(note);
  setTimeout(() => note.remove(), 5000);
}

/** A confirmation the page controls, worded with the action it performs. */
export function ask(title, text, yes) {
  const dialog = $("#ask");
  $("#ask-title").textContent = title;
  $("#ask-text").textContent = text;
  $("#ask-yes").textContent = yes;
  dialog.returnValue = "no";
  dialog.showModal();
  return new Promise((done) => dialog.addEventListener("close", () => done(dialog.returnValue === "yes"), { once: true }));
}

/** Runs one action: blocks double presses and shows what went wrong. */
export async function busy(control, action) {
  const form = control.tagName === "FORM";
  const buttons = form ? [...control.querySelectorAll("button")] : [control];
  if (buttons.some((b) => b.disabled)) return;
  // inputs wait too: what is typed while saving would be wiped when the form empties
  const locked = form ? [...control.querySelectorAll("button, input, select, textarea")].filter((el) => !el.disabled) : buttons;
  locked.forEach((b) => (b.disabled = true));
  try {
    await action();
  } catch (e) {
    toast(e.message, "bad");
  } finally {
    locked.forEach((b) => (b.disabled = false));
    if (form) control.querySelector('[aria-invalid="true"]')?.focus(); // a locked field could not take the focus
  }
}

export const submit = (action) => (e) => {
  e.preventDefault();
  const form = e.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  return busy(form, () => action(values, form));
};

export const field = (label, control) => h("label flex flex-col gap-1 text-sm", {}, h("span opacity-70", {}, label), control);
export const input = (props) => h("input input w-full", props);
export const select = (props, options, chosen) =>
  h("select select w-full", props, options.map(([value, label]) => h("option", { value, selected: String(value) === String(chosen), defaultSelected: String(value) === String(chosen) }, label)));
export const card = (...children) => h("section card bg-base-100 border border-base-300", {}, h("div card-body gap-3", {}, ...children));
export const loading = () => h("div flex justify-center p-10", {}, h("span loading loading-spinner loading-lg text-primary", { "aria-label": "Loading" }));
export const empty = (iconName, title, text, action) =>
  h("div flex flex-col items-center text-center gap-2 p-8", {}, icon(iconName, "!w-10 !h-10 text-primary"), h("p font-semibold", {}, title), h("p text-sm opacity-70", {}, text), action);
export const page = (title, sub, ...children) =>
  h("div view mx-auto max-w-5xl p-4 lg:p-8 flex flex-col gap-5", {}, h("div", {}, h("h1 text-2xl font-bold", {}, title), sub && h("p opacity-70", {}, sub)), ...children);

/** A password box with an eye button that shows or hides what is typed. */
export function passwordBox(control) {
  const reveal = h("button btn btn-square btn-outline border-base-300 join-item", { type: "button", "aria-label": "Show password", title: "Show password", "aria-pressed": "false", onclick: () => {
    const show = control.type === "password";
    control.type = show ? "text" : "password";
    reveal.setAttribute("aria-pressed", String(show));
    reveal.title = show ? "Hide password" : "Show password";
    reveal.replaceChildren(icon(show ? "eye-off" : "eye"));
  } }, icon("eye"));
  return h("div join w-full", {}, control, reveal);
}

const STRENGTH_COLOUR = { Weak: "text-error", Good: "text-amber-700", Strong: "text-success" };

/** "Strength: Weak", with the word changing colour as the password improves. */
export function strengthText() {
  const word = h("strong transition-colors duration-500");
  const line = h("small", { "aria-live": "polite", hidden: true }, "Strength: ", word);
  return [line, (level) => {
    line.hidden = !level;
    word.textContent = level;
    word.className = `transition-colors duration-500 ${STRENGTH_COLOUR[level] ?? ""}`;
  }];
}

/** True where the browser can turn the server's passkey options into a real request. */
export const passkeysWork = () => Boolean(window.PublicKeyCredential?.parseRequestOptionsFromJSON);

/** Shows the device's own passkey prompt. `kind` is "create" or "get". */
export async function passkeyPrompt(kind, options) {
  const publicKey = kind === "create" ? PublicKeyCredential.parseCreationOptionsFromJSON(options) : PublicKeyCredential.parseRequestOptionsFromJSON(options);
  try {
    return (await navigator.credentials[kind]({ publicKey })).toJSON();
  } catch (e) {
    throw new Error(e.name === "InvalidStateError" ? "This device already has a passkey for this account" : "The passkey prompt was closed. Nothing changed", { cause: e });
  }
}

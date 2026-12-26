// Home dashboard, saved places and profile.
import { api, ask, busy, card, CATEGORIES, empty, field, h, icon, input, loading, money, page, passkeyPrompt, passkeysWork, passwordBox, session, strengthText, submit, toast } from "./core.js";
import { passwordProblem, passwordStrength } from "/password.js";
import { photo } from "./photo.js";
import { tripCard } from "./trips.js";

export async function home(view, mine) {
  view.replaceChildren(loading());
  const summary = await api("/me/summary");
  if (mine()) return;
  const net = summary.trips.reduce((n, t) => n + t.balance, 0);
  const first = session.user.split(" ")[0];
  const picks = session.prefs?.interests.length ? session.prefs.interests : ["attraction", "restaurant", "stay"];
  const stat = (label, value, href) => h("a lift stat bg-base-100 border border-base-300 rounded-box", { href },
    h("div stat-title", {}, label), h("div stat-value text-2xl", {}, value));
  view.replaceChildren(page(`Hello, ${first}`, "Where to next?",
    h("div grid gap-3 sm:grid-cols-3 stagger", {},
      stat("Trips", summary.trips.length, "#/trips"),
      stat("Saved places", summary.saved, "#/saved"),
      stat(net < 0 ? "You owe" : "You are owed", money(Math.abs(net)), "#/trips")),
    !session.prefs && h("div alert", {}, icon("sparkles"), h("span", {}, "Answer four quick questions to get picks that suit you."), h("a btn btn-sm btn-primary", { href: "#/preferences" }, "Start")),
    card(h("h2 font-semibold", {}, "Picked for you"), h("div grid gap-2 grid-cols-2 sm:grid-cols-4 stagger", {},
      [...picks, "petrol", "hospital"].slice(0, 4).map((key) => h("a lift border border-base-300 rounded-box p-4 text-center font-semibold", { href: `#/explore?${key}` }, CATEGORIES[key][0])))),
    h("h2 font-semibold", {}, "Your trips"),
    summary.trips.length
      ? h("div grid gap-3 sm:grid-cols-2 stagger", {}, summary.trips.slice(0, 4).map(tripCard))
      : card(empty("map", "Plan your first trip", "Invite friends, add places day by day and split the bills.", h("a btn btn-primary", { href: "#/trips" }, "Create a trip")))));
}

export async function saved(view, mine) {
  view.replaceChildren(loading());
  const { places } = await api("/me/saved");
  if (mine()) return;
  view.replaceChildren(page("Saved places", "Places you want to visit.",
    places.length
      ? h("div grid gap-3 sm:grid-cols-2 stagger", {}, places.map((p) => {
          const [picture, credit] = photo(p.id, p.name, "h-24 w-28");
          return h("div lift bg-base-100 border border-base-300 rounded-box p-3", {},
            h("a flex items-center gap-3", { href: `#/explore/${p.id}` }, picture,
              h("span min-w-0", {}, h("span block font-semibold break-words", {}, p.name), h("span block text-sm opacity-60", {}, CATEGORIES[p.category]?.[0] ?? "Place"))),
            credit);
        }))
      : card(empty("bookmark", "Nothing saved yet", "Open a place on the map and press Save.", h("a btn btn-primary", { href: "#/explore" }, "Open the map")))));
}

function passkeyCard() {
  const list = h("div flex flex-col gap-2", {}, loading());
  const draw = async () => {
    const { passkeys } = await api("/account/passkeys");
    list.replaceChildren(...(passkeys.length ? passkeys.map((k) => h("div flex items-center gap-2", {},
      h("span grow break-words", {}, k.name, h("small block opacity-60", {}, k.last_used_at ? `Last used ${new Date(k.last_used_at).toLocaleDateString("en-IN")}` : "Not used yet")),
      h("button btn btn-ghost btn-sm text-error", { type: "button", "aria-label": `Remove passkey ${k.name}`, onclick: async (e) => {
        const control = e.currentTarget;
        if (await ask(`Remove ${k.name}?`, "That device can no longer sign in with it.", "Remove")) busy(control, async () => { await api(`/account/passkeys/${encodeURIComponent(k.id)}`, "DELETE"); await draw(); });
      } }, "Remove"))) : [h("p text-sm opacity-60", {}, "No passkeys yet.")]));
  };
  draw().catch((e) => list.replaceChildren(h("p text-error text-sm", {}, e.message)));
  return card(h("h2 font-semibold", {}, "Passkeys"),
    h("p text-sm opacity-70", {}, "Sign in with your fingerprint, face or screen lock instead of typing a password."),
    list,
    passkeysWork()
      ? h("form flex flex-col gap-2", { onsubmit: submit(async (v, form) => {
          const options = await api("/account/passkeys/options", "POST", { password: v.password });
          await api("/account/passkeys", "POST", { name: v.name, response: await passkeyPrompt("create", options) });
          form.reset();
          toast("Passkey added", "ok");
          await draw();
        }) },
          field("Name for this device", input({ name: "name", maxLength: 40, required: true })),
          field("Your password", passwordBox(input({ name: "password", type: "password", maxLength: 200, autocomplete: "current-password", required: true }))),
          h("button btn btn-outline", { type: "submit" }, "Add a passkey"))
      : h("p text-sm", {}, "This browser cannot create passkeys."));
}

export function profile(view, signOut) {
  const [level, showStrength] = strengthText();
  const gone = (message) => { signOut(); toast(message, "ok"); };
  view.replaceChildren(page("Profile", session.user,
    card(h("h2 font-semibold", {}, "Travel preferences"),
      h("p text-sm opacity-70", {}, session.prefs ? "These shape your picks and the search distance." : "Not answered yet."),
      h("a btn btn-outline", { href: "#/preferences" }, icon("sliders-horizontal"), session.prefs ? "Change my answers" : "Answer now")),
    card(h("h2 font-semibold", {}, "Change password"), h("form flex flex-col gap-2", { onsubmit: submit(async (v, form) => {
      const why = passwordProblem(v.password, "", session.user);
      if (why) throw new Error(why);
      await api("/account/password", "POST", v);
      form.reset();
      showStrength("");
      toast("Password changed. Other devices were signed out.", "ok");
    }) },
      field("Current password", passwordBox(input({ name: "current", type: "password", maxLength: 200, autocomplete: "current-password", required: true }))),
      field("New password", passwordBox(input({ name: "password", type: "password", maxLength: 200, autocomplete: "new-password", required: true, oninput: (e) => showStrength(passwordStrength(e.target.value, "", session.user)) }))),
      level,
      h("button btn btn-primary", { type: "submit" }, "Change password"))),
    passkeyCard(),
    card(h("h2 font-semibold", {}, "Sessions"),
      h("button btn btn-outline", { type: "button", onclick: (e) => busy(e.currentTarget, async () => { await api("/auth/logout", "POST", {}); gone("Signed out"); }) }, icon("log-out"), "Sign out"),
      h("button btn btn-ghost", { type: "button", onclick: async (e) => {
        const control = e.currentTarget;
        if (await ask("Sign out everywhere?", "Every device, including this one, has to sign in again.", "Sign out everywhere")) busy(control, async () => { await api("/account/sign-out-everywhere", "POST", {}); gone("Signed out everywhere"); });
      } }, "Sign out on every device")),
    card(h("h2 font-semibold", {}, "Your data"),
      h("a btn btn-outline", { href: "/v1/account/export", download: "trailmate-my-data.json" }, "Download my data"),
      h("div flex gap-3 text-sm", {}, h("a link link-primary", { href: "#/privacy" }, "Privacy notice"), h("a link link-primary", { href: "#/terms" }, "Terms of use"))),
    card(h("h2 font-semibold text-error", {}, "Delete account"),
      h("p text-sm", {}, "This cannot be undone. Shared bills stay, under “Former member”."),
      h("form flex gap-2 items-end", { onsubmit: submit(async (v) => {
        if (!(await ask("Delete your account for good?", "Your profile, reviews, saved places and trips only you use are deleted.", "Delete my account"))) return;
        await api("/account/delete", "POST", v);
        gone("Your account was deleted");
      }) }, field("Current password", passwordBox(input({ name: "password", type: "password", maxLength: 200, autocomplete: "current-password", required: true }))), h("button btn btn-error", { type: "submit" }, "Delete")))));
}

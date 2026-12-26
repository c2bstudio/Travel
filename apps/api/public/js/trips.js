import { api, ask, busy, card, day, empty, field, h, icon, input, loading, money, page, select, session, submit, toast, toMinor } from "./core.js";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD", "THB", "LKR"]; // same list as packages/shared/src/fx.ts

export async function tripList(view, mine) {
  view.replaceChildren(loading());
  const { trips } = await api("/me/summary");
  if (mine()) return;
  const go = async (path, data) => {
    const { id } = await api(path, "POST", { ...data, displayName: session.user });
    location.hash = `#/trips/${id}`;
  };
  view.replaceChildren(page("Trips", "Plan days together and keep the money straight.",
    trips.length
      ? h("div grid gap-3 sm:grid-cols-2 stagger", {}, trips.map(tripCard))
      : card(empty("map", "No trips yet", "Create one, or join with a code a friend sent you.")),
    h("div grid gap-3 md:grid-cols-2", {},
      card(h("h2 font-semibold", {}, "Start a trip"), h("form flex flex-col gap-2", { onsubmit: submit((v) => go("/trips", { name: v.name })) },
        field("Trip name", input({ name: "name", maxLength: 120, required: true, placeholder: "Goa in January" })),
        h("button btn btn-primary", { type: "submit" }, icon("plus"), "Create trip"))),
      card(h("h2 font-semibold", {}, "Join a trip"), h("form flex flex-col gap-2", { onsubmit: submit((v) => go("/join", { token: v.token.trim() })) },
        field("Invite code", input({ name: "token", maxLength: 100, required: true })),
        h("button btn btn-outline", { type: "submit" }, "Join trip"))))));
}

export const tripCard = (t) =>
  h("a lift card bg-base-100 border border-base-300", { href: `#/trips/${t.id}` },
    h("div card-body gap-1", {},
      h("h2 font-semibold flex items-center gap-2", {}, icon("map", "text-primary"), t.name),
      h("p text-sm opacity-70", {}, `${t.people} ${t.people === 1 ? "person" : "people"}, ${t.stops} ${t.stops === 1 ? "stop" : "stops"}`),
      h("p text-sm", { class: t.balance < 0 ? "text-error" : t.balance > 0 ? "text-success" : "opacity-70" }, balanceText(t.balance, "You"))));

const balanceText = (n, who) => (n === 0 ? `${who === "You" ? "You are" : `${who} is`} net zero` : n > 0 ? `${who === "You" ? "You are" : `${who} is`} owed ${money(n)}` : `${who} ${who === "You" ? "owe" : "owes"} ${money(-n)}`);

const drafts = new Map(); // half-typed bill per trip, so a redraw or tab switch keeps it
const paying = new Map(); // id of a payment being recorded, kept across redraws so trying again records it once
/** Half-typed bills belong to whoever typed them. */
export const forgetDrafts = () => { drafts.clear(); paying.clear(); };
const newDraft = () => ({ id: crypto.randomUUID(), title: "", amount: "", currency: "INR", rate: "", paidBy: null, mode: "equal", off: new Set(), values: {} });

export async function tripPage(view, id, tab, mine) {
  view.replaceChildren(loading());
  let t;
  let latest = 0;
  const draw = async () => {
    const asked = ++latest;
    const got = await api(`/trips/${id}`);
    if (mine() || asked !== latest) return; // the page moved on, or a newer answer is coming
    t = got;
    paint();
  };
  const change = (control, path, method, data, done) =>
    busy(control, async () => { await api(`/trips/${id}${path}`, method, data); if (done) toast(done, "ok"); await draw(); });

  function paint() {
    const nameOf = Object.fromEntries(t.members.map((m) => [m.id, m.name]));
    const who = (m) => nameOf[m] ?? "Someone";
    const isOwner = t.members.some((m) => m.id === t.me && m.role === "owner");
    const tabs = [["plan", "Plan", "calendar-days"], ["people", "People", "users"], ["expenses", "Expenses", "receipt"], ["balances", "Balances", "scale"], ["settings", "Settings", "settings"]];
    const body = { plan, people, expenses, balances, settings }[tab] ?? plan;
    view.replaceChildren(page(t.trip.name, null,
      h("a link text-sm flex items-center gap-1", { href: "#/trips" }, icon("arrow-left", "!w-4 !h-4"), "All trips"),
      h("div tabs tabs-border overflow-x-auto flex-nowrap", { role: "tablist" }, tabs.map(([key, label, name]) =>
        h("a tab gap-1", { role: "tab", class: key === tab ? "tab-active" : "", "aria-selected": String(key === tab), href: `#/trips/${id}/${key}` }, icon(name, "!w-4 !h-4"), label))),
      h("div view flex flex-col gap-4", {}, body({ who, isOwner }))));
  }

  function plan() {
    if (!t.items.length) return card(empty("map-pin", "Nothing planned yet", "Pick places on the map and choose “Add to trip”.", h("a btn btn-primary", { href: "#/explore" }, "Open the map")));
    const days = [...new Set(t.items.map((i) => i.day ?? 0))].sort((a, b) => a - b);
    return [
      ...days.map((d) => card(h("h2 font-semibold", {}, `Day ${d + 1}`), h("ul timeline timeline-vertical timeline-compact timeline-snap-icon", {},
        t.items.filter((i) => (i.day ?? 0) === d).map((i, n, all) => {
          const move = (label, iconName, direction) => h("button btn btn-ghost btn-xs btn-square", { type: "button", "aria-label": `Move ${i.name} ${label}`, onclick: (e) => change(e.currentTarget, `/items/${i.id}`, "PATCH", { move: direction }) }, icon(iconName, "!w-4 !h-4"));
          const pick = select({ "aria-label": `Day for ${i.name}`, class: "select-xs !w-24" }, Array.from({ length: Math.max(14, d + 1) }, (_, k) => [k, `Day ${k + 1}`]), d);
          pick.addEventListener("change", () => change(pick, `/items/${i.id}`, "PATCH", { day: Number(pick.value) }));
          return h("li", {}, n > 0 && h("hr"), h("div timeline-middle", {}, h("span block w-2.5 h-2.5 rounded-full bg-primary")),
            h("div timeline-end w-full mb-3 pl-2", {}, h("div font-medium", {}, i.time ? `${i.time} ${i.name}` : i.name),
              h("div flex gap-1 items-center flex-wrap", {}, pick,
                n > 0 && move("earlier", "arrow-up", "up"), n < all.length - 1 && move("later", "arrow-down", "down"),
                h("button btn btn-ghost btn-xs", { type: "button", "aria-label": `Remove ${i.name}`, onclick: (e) => change(e.currentTarget, `/items/${i.id}`, "DELETE") }, "Remove"))),
            n < all.length - 1 && h("hr"));
        })))),
      h("a btn btn-outline", { href: "#/explore" }, icon("plus"), "Add more places"),
    ];
  }

  function people({ isOwner }) {
    const code = h("output block text-sm break-all font-mono");
    return [
      card(h("ul flex flex-col gap-2", {}, t.members.map((m) => h("li flex items-center gap-3", {},
        h("div avatar avatar-placeholder", {}, h("div bg-primary text-primary-content w-10 rounded-field", {}, m.name.slice(0, 1).toUpperCase())),
        h("div flex-1 min-w-0", {}, h("div font-medium", {}, m.name), h("div text-xs opacity-60", {}, m.role === "guest" ? "No account" : m.role === "owner" ? "Organiser" : "Member")),
        isOwner && m.id !== t.me && h("button btn btn-ghost btn-sm", { type: "button", "aria-label": `Remove ${m.name}`, onclick: async (e) => {
          const control = e.currentTarget;
          if (await ask(`Remove ${m.name}?`, "Only possible if they are not part of any bill.", "Remove")) change(control, `/members/${m.id}`, "DELETE");
        } }, "Remove"))))),
      isOwner && card(h("h2 font-semibold", {}, "Invite a friend"),
        h("form flex gap-2 items-end", { onsubmit: submit(async (v, form) => {
          const lasts = form.elements.minutes.selectedOptions[0].textContent;
          const { token } = await api(`/trips/${id}/invite`, "POST", { minutes: Number(v.minutes) });
          code.textContent = `Send this code to one friend (works once, ${lasts}): ${token}`;
        }) }, field("Invite lasts", select({ name: "minutes" }, [[30, "30 minutes"], [2880, "2 days"], [10080, "7 days"]], 2880)), h("button btn btn-primary", { type: "submit" }, "Make code")),
        code),
      isOwner && card(h("h2 font-semibold", {}, "Add someone without an account"),
        h("form flex gap-2 items-end", { onsubmit: submit(async (v) => { await api(`/trips/${id}/guests`, "POST", v); await draw(); }) },
          field("Name", input({ name: "displayName", maxLength: 60, required: true })), h("button btn btn-outline", { type: "submit" }, "Add"))),
    ];
  }

  function expenses({ who }) {
    if (!drafts.has(id)) drafts.set(id, newDraft());
    const d = drafts.get(id);
    d.paidBy = t.members.some((m) => m.id === d.paidBy) ? d.paidBy : t.me;
    const keep = (key) => (e) => (d[key] = e.target.value);
    const rateBox = field("Rupees for 1 unit", input({ name: "rate", inputMode: "decimal", maxLength: 15, value: d.rate, oninput: keep("rate") }));
    rateBox.hidden = d.currency === "INR";
    const rows = h("div flex flex-col gap-2");
    const drawSplit = () => rows.replaceChildren(...t.members.map((m) => {
      const key = `${d.mode}:${m.id}`;
      return h("div flex items-center gap-2", {},
        h("label flex items-center gap-2 flex-1", {}, h("input checkbox checkbox-sm checkbox-primary", { type: "checkbox", checked: !d.off.has(m.id), onchange: (e) => (e.target.checked ? d.off.delete(m.id) : d.off.add(m.id)) }), m.name),
        d.mode !== "equal" && input({ class: "input-sm !w-28", inputMode: "decimal", "aria-label": `${d.mode} for ${m.name}`, value: d.values[key] ?? (d.mode === "shares" ? "1" : ""), oninput: (e) => (d.values[key] = e.target.value) }));
    }));
    drawSplit();

    const split = () => {
      const picked = t.members.filter((m) => !d.off.has(m.id));
      if (!picked.length) throw new Error("Pick at least one person");
      if (d.mode === "equal") return { mode: d.mode, members: picked.map((m) => m.id) };
      const entries = Object.fromEntries(picked.map((m) => {
        const text = (d.values[`${d.mode}:${m.id}`] ?? (d.mode === "shares" ? "1" : "")).trim();
        // percent is sent as basis points and exact amounts as paise: both are "value times 100"
        const value = d.mode === "shares" ? (/^\d{1,6}$/.test(text) ? Number(text) : null) : toMinor(text);
        if (value === null) throw new Error("Fill a number for every ticked person");
        return [m.id, value];
      }));
      return { mode: d.mode, [{ shares: "weights", percent: "basisPoints", exact: "amounts" }[d.mode]]: entries };
    };

    const save = submit(async () => {
      const amount = toMinor(d.amount);
      if (!amount) throw new Error("Enter an amount like 250 or 250.50");
      const foreign = d.currency !== "INR";
      if (foreign && !(Number(d.rate) > 0 && /^\d{1,6}(\.\d{1,8})?$/.test(d.rate.trim()))) throw new Error("Enter the exchange rate, like 83.25");
      try {
        await api(`/trips/${id}/expenses`, "POST", { id: d.id, title: d.title, amount, paidBy: d.paidBy, split: split(), currency: d.currency, ...(foreign ? { rate: d.rate.trim() } : {}) });
      } catch (e) {
        if (e.status !== 409) throw e;
        d.id = crypto.randomUUID();
        await draw();
        throw new Error("An earlier version of this bill was already saved. Check the list before saving again.", { cause: e });
      }
      Object.assign(d, { id: crypto.randomUUID(), title: "", amount: "" }); // keep who paid and how it was split
      toast("Expense saved", "ok");
      await draw();
    });

    return [
      card(h("h2 font-semibold", {}, "Add an expense"), h("form grid gap-2 sm:grid-cols-2", { onsubmit: save },
        field("What was it for", input({ required: true, maxLength: 120, value: d.title, oninput: keep("title"), placeholder: "Dinner" })),
        field("Amount", input({ required: true, inputMode: "decimal", value: d.amount, oninput: keep("amount") })),
        field("Currency", select({ onchange: (e) => { d.currency = e.target.value; d.rate = ""; rateBox.querySelector("input").value = ""; rateBox.hidden = d.currency === "INR"; } }, CURRENCIES.map((c) => [c, c]), d.currency)),
        rateBox,
        field("Paid by", select({ onchange: keep("paidBy") }, t.members.map((m) => [m.id, m.name]), d.paidBy)),
        field("Split", select({ onchange: (e) => { d.mode = e.target.value; drawSplit(); } }, [["equal", "Equally"], ["shares", "By shares"], ["percent", "By percent"], ["exact", "By exact amounts"]], d.mode)),
        h("fieldset fieldset sm:col-span-2 border border-base-300 rounded-field p-3", {}, h("legend fieldset-legend", {}, "Between"), rows),
        h("button btn btn-primary sm:col-span-2", { type: "submit" }, "Save expense"))),
      card(t.expenses.length ? h("ul flex flex-col divide-y divide-base-300", {}, t.expenses.map((x) => h("li py-2 flex gap-3 items-start", {},
        h("div flex-1 min-w-0", { class: x.voided ? "voided" : "" },
          h("div font-medium", {}, x.title),
          h("div text-sm", {}, `${x.currency === "INR" ? money(x.amount) : `${x.currency} ${(x.originalAmount / 100).toFixed(2)} at ${x.rate} (${money(x.amount)})`}, paid by ${who(x.paidBy)}`),
          h("div text-xs opacity-60", {}, `Shares: ${Object.entries(x.shares ?? {}).map(([m, n]) => `${who(m)} ${money(n)}`).join(", ")}`)),
        x.voided ? h("span badge badge-ghost", {}, "Void") : h("button btn btn-ghost btn-sm", { type: "button", "aria-label": `Void ${x.title}`, onclick: async (e) => {
          const control = e.currentTarget;
          if (await ask(`Void “${x.title}”?`, "It stays in the list, crossed out, and leaves the balances.", "Void expense")) change(control, `/expenses/${x.id}/void`, "POST", {});
        } }, "Void"))))
        : empty("receipt", "No expenses yet", "Add the first bill above.")),
    ];
  }

  function balances({ who }) {
    const me = t.members.find((m) => m.id === t.me);
    return [
      card(h("h2 font-semibold", {}, "Who stands where"), h("p text-xs opacity-60", {}, "All balances are in rupees."),
        h("ul flex flex-col gap-1", {}, t.members.map((m) => {
          const n = t.balances[m.id] ?? 0;
          return h("li", { class: n < 0 ? "text-error" : n > 0 ? "text-success" : "" }, balanceText(n, m.name));
        }))),
      card(h("h2 font-semibold", {}, "Settle up"), t.transfers.length ? h("p text-sm", {}, `${money(t.transfers.reduce((sum, x) => sum + x.amount, 0))} still to pay`) : null, t.transfers.length ? h("ul flex flex-col gap-2", {}, t.transfers.map((x) => {
        const upi = t.members.find((m) => m.id === x.to)?.upi;
        // one id for this payment as shown: it changes only once a newer payment appears
        const seen = [id, x.from, x.to, x.amount, t.payments[0]?.id].join(":");
        if (!paying.has(seen)) paying.set(seen, crypto.randomUUID());
        const settlementId = paying.get(seen);
        return h("li flex gap-2 items-center flex-wrap", {}, h("span flex-1", {}, `${who(x.from)} pays ${who(x.to)} ${money(x.amount)}`,
          h("ul text-xs opacity-60", {}, (t.breakdown[`${x.from}:${x.to}`] ?? []).map((l) => h("li", {}, `${l.title}: ${l.amount < 0 ? "less " : ""}${money(Math.abs(l.amount))}`)))),
          upi && h("a btn btn-sm btn-outline", { href: `upi://pay?${new URLSearchParams({ pa: upi, am: (x.amount / 100).toFixed(2), cu: "INR", tn: "Trailmate" })}` }, "Pay by UPI"),
          h("button btn btn-sm btn-primary", { type: "button", onclick: (e) => change(e.currentTarget, "/settlements", "POST", { id: settlementId, from: x.from, to: x.to, amount: x.amount }, "Payment recorded") }, "Mark as paid"));
      })) : empty("party-popper", "Everyone is settled", "Nothing to pay right now.")),
      card(h("h2 font-semibold", {}, "Payments made"), t.payments.length
        ? h("ul text-sm", {}, t.payments.map((p) => h("li", {}, `${who(p.from)} paid ${who(p.to)} ${money(p.amount)} on ${day(p.at)}`)))
        : h("p text-sm opacity-60", {}, "No payments yet")),
      card(h("form flex gap-2 items-end", { onsubmit: submit(async (v) => { await api(`/trips/${id}/upi`, "PUT", v); toast("UPI id saved", "ok"); await draw(); }) },
        field("Your UPI id, so others can pay you", input({ name: "upi", maxLength: 100, required: true, placeholder: "name@bank", value: me?.upi ?? "" })), h("button btn btn-outline", { type: "submit" }, "Save"))),
    ];
  }

  function settings({ isOwner }) {
    const remove = (title, text, yes, path, done) => async (e) => {
      const control = e.currentTarget;
      if (await ask(title, text, yes)) busy(control, async () => { await api(path, "DELETE"); toast(done, "ok"); location.hash = "#/trips"; });
    };
    if (!isOwner) return card(h("button btn btn-outline btn-error", { type: "button", onclick: remove(`Leave “${t.trip.name}”?`, "Only possible if you are not part of any bill.", "Leave trip", `/trips/${id}/members/${t.me}`, "You left the trip") }, "Leave trip"));
    return [
      card(h("form flex gap-2 items-end", { onsubmit: submit(async (v) => { await api(`/trips/${id}`, "PATCH", v); toast("Renamed", "ok"); await draw(); }) },
        field("Trip name", input({ name: "name", maxLength: 120, required: true, value: t.trip.name })), h("button btn btn-primary", { type: "submit" }, "Rename"))),
      card(h("p text-sm", {}, "Deleting removes the trip and all its bills for everyone."),
        h("button btn btn-outline btn-error", { type: "button", onclick: remove(`Delete “${t.trip.name}”?`, "Everyone loses the plan and all bills. This cannot be undone.", "Delete trip", `/trips/${id}`, "Trip deleted") }, "Delete trip")),
    ];
  }

  await draw();
}

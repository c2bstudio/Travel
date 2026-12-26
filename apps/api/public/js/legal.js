// Privacy notice and terms. Drafts: a lawyer should read them before launch.
import { h, page } from "./core.js";

const PAGES = {
  privacy: ["Privacy notice", [
    ["What we keep", "Your name, email and a scrambled form of your password. Your trips, the places you save, your reviews, the bills you enter and, if you add it, your UPI id."],
    ["Location", "Your position is used to show what is near you when you ask. It is not stored."],
    ["Who else receives something", "The map comes from OpenFreeMap. Photos load from Wikimedia. Words you search for a town are sent to OpenStreetMap. Start the day opens Google Maps with the places on your plan. Each of these sees your internet address."],
    ["Who can see what", "People on a trip see its plan, members and bills. Reviews are public and show your first name."],
    ["How long", "Until you delete your account. Sessions and emailed links are removed when they expire, and sign-ups never confirmed after 7 days. Sign-ins and account changes are logged, without passwords or other values, for one year; after you delete your account that log holds only a random number for you. A trip, stop, review or saved place you delete is hidden at once and removed for good after 30 days. Shared bills stay after you leave, under Former member."],
    ["Your choices", "Download your data or delete your account from Profile."],
    ["Contact", "A privacy contact will be named here before launch."],
  ]],
  terms: ["Terms of use", [
    ["Who can use it", "People aged 13 or older."],
    ["Your content", "Write only what you know to be true. Do not post abuse, spam or other people's personal details. Reviews that several people report are hidden."],
    ["Place information", "It comes from OpenStreetMap and other travellers and can be wrong or old. Check opening times, prices and safety yourself, and do not rely on the app in an emergency."],
    ["Money", "Trailmate records who owes whom. It does not move money or hold it."],
    ["Ending", "You can delete your account at any time. Accounts that abuse the service may be closed."],
  ]],
};

export function legal(view, which) {
  const [title, parts] = PAGES[which];
  view.replaceChildren(page(title, "Draft, not yet reviewed by a lawyer.",
    ...parts.map(([head, text]) => h("section", {}, h("h2 font-semibold", {}, head), h("p", {}, text))),
    h("a link link-primary", { href: "#/explore" }, "Back to the map")));
}

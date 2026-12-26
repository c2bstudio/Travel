// Routing and the app shell. Addresses look like #/trips/<id>/expenses.
import { $, api, h, icon, session, toast } from "./core.js";
import { authScreen, tokens } from "./auth.js";
import { explore, forgetExplore } from "./explore.js";
import { legal } from "./legal.js";
import { home, profile, saved } from "./pages.js";
import { forgetDrafts, tripList, tripPage } from "./trips.js";
import { skipped, syncPrefs, welcome, localPrefs } from "./welcome.js";

const MENU = [["home", "Home", "layout-dashboard"], ["explore", "Explore", "map"], ["trips", "Trips", "luggage"], ["saved", "Saved", "bookmark"], ["profile", "Profile", "user-round"]];
const AUTH = ["signin", "signup", "forgot", "verify", "reset"];
const PRIVATE = ["home", "trips", "saved", "profile"];
let visit = 0; // a slow screen must not draw over the one opened after it

function chrome(route, full) {
  $("#sidebar").classList.toggle("lg:flex", !full);
  $("#shell").classList.toggle("lg:grid", !full);
  $("#topbar").hidden = full;
  $("#dock").hidden = full;
  const items = session.user ? MENU : [MENU[1], ["signin", "Sign in", "log-in"]];
  $("#side-menu").replaceChildren(...items.map(([key, label, name]) =>
    h("li", {}, h("a flex flex-col gap-1 px-1 py-2 text-[11px]", { href: `#/${key}`, class: key === route ? "menu-active" : "", "aria-current": key === route ? "page" : null }, icon(name), label))));
  $("#dock").replaceChildren(...items.map(([key, label, name]) =>
    h("a", { href: `#/${key}`, class: key === route ? "dock-active text-primary" : "", "aria-current": key === route ? "page" : null }, icon(name), h("span dock-label", {}, label))));
  $("#side-user").textContent = session.user ? session.user.split(" ")[0] : "Guest";
}

function render() {
  const [path, query] = location.hash.slice(2).split("?");
  let [route = "", id, tab] = path.split("/");
  if (!route) route = session.user ? "home" : skipped() ? "explore" : "welcome";
  if (PRIVATE.includes(route) && !session.user) route = "signin";
  if (AUTH.includes(route) && session.user && route !== "reset") route = "home";
  if ((route === "reset" && !tokens.reset) || (route === "verify" && !tokens.verify)) route = "signin";

  const mine = ++visit;
  const stale = () => mine !== visit;
  const view = $("#view");
  const full = route === "welcome" || route === "preferences" || AUTH.includes(route);
  chrome(route, full);
  const isLegal = route === "privacy" || route === "terms";
  view.hidden = route === "explore";
  $("#explore").hidden = route !== "explore";
  document.title = `${MENU.find((m) => m[0] === route)?.[1] ?? "Welcome"} - Trailmate`;

  const fail = (e) => {
    if (stale()) return;
    if (e.status === 401) return signOut();
    view.replaceChildren(h("div p-8 text-center", {}, h("p", {}, e.message), h("button btn btn-primary mt-3", { type: "button", onclick: render }, "Try again")));
  };
  try {
    if (isLegal) return legal(view, route);
    if (route === "explore") return explore(id, query);
    if (route === "welcome") return welcome(view);
    if (route === "preferences") return welcome(view, { redo: true });
    if (AUTH.includes(route)) return authScreen(view, route, signedIn);
    if (route === "trips" && id) return void tripPage(view, id, tab ?? "plan", stale).catch(fail);
    if (route === "trips") return void tripList(view, stale).catch(fail);
    if (route === "saved") return void saved(view, stale).catch(fail);
    if (route === "profile") return profile(view, signOut);
    return void home(view, stale).catch(fail);
  } catch (e) {
    fail(e);
  }
}

async function signedIn(name) {
  forgetAccount();
  session.user = name;
  try { await syncPrefs(); } catch (e) { toast(e.message, "bad"); }
  location.hash = "#/home";
  render();
}

function forgetAccount() {
  forgetExplore();
  forgetDrafts();
}

function signOut() {
  forgetAccount();
  session.user = null;
  session.prefs = null;
  location.hash = "#/signin";
  render();
}

addEventListener("hashchange", () => { render(); $("#view").focus({ preventScroll: true }); });

session.prefs = localPrefs();
try {
  // a reset link must show its form even when this browser is still signed in
  if (!tokens.reset) {
    session.user = (await api("/auth/me")).name;
    await syncPrefs();
  }
} catch (e) {
  if (e.status !== 401) toast(e.message, "bad");
}
render();

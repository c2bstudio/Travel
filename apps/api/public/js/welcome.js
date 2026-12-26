// First visit: what describes you, one question per screen. Answers stay in this browser until there is an account.
import { api, h, icon, session, toast } from "./core.js";

const QUESTIONS = [
  { key: "traveller", title: "What describes you best?", options: [
    ["solo", "Solo traveller", "user"], ["couple", "Travelling as a couple", "heart"], ["family", "Family with children", "baby"],
    ["friends", "Group of friends", "users"], ["work", "Travelling for work", "briefcase"]] },
  { key: "interests", many: true, title: "What do you enjoy on a trip?", hint: "Pick all that apply.", options: [
    ["attraction", "Sights and beaches", "landmark"], ["restaurant", "Food and cafes", "utensils"], ["stay", "Good places to stay", "bed-double"], ["viewpoint", "Views and nature", "binoculars"]] },
  { key: "budget", title: "How do you like to spend?", options: [
    ["low", "Keep it cheap", "piggy-bank"], ["medium", "A comfortable middle", "wallet"], ["high", "Treat myself", "gem"]] },
  { key: "transport", title: "How will you get around?", hint: "This sets how far the map searches.", options: [
    ["walk", "On foot", "footprints"], ["bike", "Scooter or bike", "bike"], ["car", "Car", "car"], ["public", "Bus or taxi", "bus"]] },
];

const KEY = "tm-prefs"; // travel tastes only, nothing that identifies anyone
// A browser may refuse storage altogether; the app then simply forgets between visits.
function stored(method, ...args) {
  try { return localStorage[method](...args); } catch { return null; }
}
export const localPrefs = () => {
  try { return JSON.parse(stored("getItem", KEY)); } catch { return null; }
};
export const skipped = () => stored("getItem", "tm-welcomed") === "1";

/** After sign-in: the account's answers win; otherwise the ones given before signing up are saved to it. */
export async function syncPrefs() {
  const { preferences } = await api("/me/preferences");
  const local = localPrefs();
  if (preferences) session.prefs = preferences;
  else if (local) {
    await api("/me/preferences", "PUT", local);
    session.prefs = local;
  } else session.prefs = null;
  stored("removeItem", KEY);
}

export function welcome(view, { redo = false } = {}) {
  const answers = { traveller: null, interests: [], budget: null, transport: null, ...(redo ? session.prefs : null) };
  let step = redo ? 0 : -1;

  const finish = async () => {
    const done = { ...answers };
    stored("setItem", "tm-welcomed", "1");
    if (session.user) {
      const here = location.hash;
      try {
        await api("/me/preferences", "PUT", done);
        session.prefs = done;
        toast("Your preferences are saved", "ok");
        if (location.hash === here) location.hash = "#/home"; // they may have gone elsewhere while it saved
      } catch (e) {
        toast(e.message, "bad");
      }
      return;
    }
    stored("setItem", KEY, JSON.stringify(done));
    session.prefs = done;
    step = QUESTIONS.length;
    draw();
  };

  const screen = (...children) =>
    view.replaceChildren(h("div min-h-dvh hero flex items-center justify-center p-4", {}, h("div view card bg-base-100 text-base-content w-full max-w-lg shadow-2xl", {}, h("div card-body gap-4", {}, ...children))));

  function draw() {
    if (step === -1) {
      return screen(
        icon("compass", "!w-12 !h-12 text-primary"),
        h("h1 text-3xl font-bold", {}, "Plan less. Travel more."),
        h("p opacity-70", {}, "Find places on one map, plan days with your group and split the bills fairly."),
        h("button btn btn-primary btn-lg", { type: "button", onclick: () => { step = 0; draw(); } }, "Get started", icon("arrow-right")),
        h("a btn btn-ghost", { href: "#/signin" }, "I already have an account"),
      );
    }
    if (step === QUESTIONS.length) {
      return screen(
        icon("circle-check", "!w-12 !h-12 text-success"),
        h("h1 text-2xl font-bold", {}, "Your map is ready"),
        h("p opacity-70", {}, "Create a free account to keep these answers, save places and plan trips with others."),
        h("a btn btn-primary", { href: "#/signup" }, "Create my account"),
        h("a btn btn-outline", { href: "#/explore" }, "Look around first"),
      );
    }
    const q = QUESTIONS[step];
    const chosen = () => (q.many ? answers[q.key] : [answers[q.key]]);
    const next = () => { if (step === QUESTIONS.length - 1) finish(); else { step++; draw(); } };
    const forward = h("button btn btn-primary", { type: "button", disabled: !chosen().some(Boolean), onclick: next }, step === QUESTIONS.length - 1 ? "Finish" : "Next", icon("arrow-right"));
    const buttons = q.options.map(([value, label, name]) =>
      h("button choice lift btn btn-outline border-base-300 h-auto justify-start gap-3 py-4", {
        type: "button",
        "aria-pressed": String(chosen().includes(value)),
        onclick: (e) => {
          if (q.many) answers[q.key] = chosen().includes(value) ? chosen().filter((v) => v !== value) : [...chosen(), value];
          else answers[q.key] = value;
          buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(chosen().includes(q.options[i][0]))));
          forward.disabled = !chosen().some(Boolean);
          e.currentTarget.focus();
        },
      }, icon(name, "text-primary"), label),
    );
    screen(
      h("progress progress progress-primary", { value: step + 1, max: QUESTIONS.length, "aria-label": `Question ${step + 1} of ${QUESTIONS.length}` }),
      h("p text-sm opacity-60", {}, `Question ${step + 1} of ${QUESTIONS.length}`),
      h("h1 text-2xl font-bold", {}, q.title),
      q.hint && h("p opacity-70", {}, q.hint),
      h("div stagger flex flex-col gap-2", { role: "group", "aria-label": q.title }, buttons),
      h("div flex justify-between items-center gap-2", {},
        h("button btn btn-ghost", { type: "button", onclick: () => { if (redo && step === 0) location.hash = "#/profile"; else { step--; draw(); } } }, "Back"),
        !redo && h("button btn btn-link", { type: "button", onclick: () => { stored("setItem", "tm-welcomed", "1"); location.hash = "#/explore"; } }, "Skip"),
        forward),
    );
  }
  draw();
}

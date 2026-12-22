import { api, h, icon, session, toast, busy, field, input, passkeyPrompt, passkeysWork } from "./core.js";
import { passwordProblem, passwordStrength } from "/password.js";

const MODES = {
  signin: { title: "Welcome back", button: "Sign in", fields: ["email", "password"], links: ["signup", "forgot"] },
  signup: { title: "Create your account", button: "Create account", fields: ["name", "email", "password"], links: ["signin"], fresh: true },
  forgot: { title: "Forgot password", button: "Send reset link", fields: ["email"], links: ["signin"], intro: "Enter your email. We will send a link to set a new password." },
  verify: { title: "Confirm your account", button: "Confirm and sign in", fields: ["email", "password"], links: ["signin"], intro: "Enter the email and password you signed up with." },
  reset: { title: "Set a new password", button: "Change password", fields: ["password"], links: ["signin"], intro: "This signs you out on every device.", fresh: true },
};
const LINKS = { signup: "Create an account", forgot: "Forgot password?", signin: "Back to sign in" };

/** One-time tokens from the emailed link, taken out of the address bar at once. */
export const tokens = (() => {
  const params = new URLSearchParams(location.search);
  const found = { verify: params.get("verify"), reset: params.get("reset") };
  if (found.verify || found.reset) history.replaceState(null, "", `/#/${found.reset ? "reset" : "verify"}`);
  return found;
})();

export function authScreen(view, mode, onSignedIn) {
  const m = MODES[mode];
  const controls = {
    name: input({ name: "name", maxLength: 60, autocomplete: "name" }),
    email: input({ name: "email", type: "email", maxLength: 254, autocomplete: "email" }),
    password: input({ name: "password", type: "password", maxLength: 200, autocomplete: m.fresh ? "new-password" : "current-password" }),
  };
  const errors = Object.fromEntries(Object.keys(controls).map((k) => [k, h("small text-error", { id: `e-${k}` })]));
  const bar = h("progress progress w-full", { value: 0, max: 3, hidden: true, "aria-hidden": "true" });
  const strength = h("small", { "aria-live": "polite" });

  const setError = (name, text) => {
    errors[name].textContent = text;
    controls[name].setAttribute("aria-invalid", String(Boolean(text)));
    controls[name].classList.toggle("input-error", Boolean(text));
    if (text) controls[name].setAttribute("aria-describedby", `e-${name}`);
    else controls[name].removeAttribute("aria-describedby");
  };
  const reveal = h("button btn btn-outline border-base-300 join-item", { type: "button", "aria-pressed": "false", onclick: () => {
    const show = controls.password.type === "password";
    controls.password.type = show ? "text" : "password";
    reveal.textContent = show ? "Hide" : "Show";
    reveal.setAttribute("aria-pressed", String(show));
  } }, "Show");

  const boxes = {
    name: field("Your name", controls.name),
    email: field("Email", controls.email),
    password: field("Password", h("div join w-full", {}, controls.password, reveal)),
  };
  for (const [name, control] of Object.entries(controls)) {
    control.addEventListener("input", () => {
      setError(name, "");
      if (!m.fresh) return;
      const level = passwordStrength(controls.password.value, controls.email.value, controls.name.value);
      const at = ["Weak", "Good", "Strong"].indexOf(level) + 1;
      bar.hidden = !level;
      bar.value = at;
      bar.className = `progress w-full ${["", "progress-error", "progress-warning", "progress-success"][at]}`;
      strength.textContent = level ? `Strength: ${level}` : "";
    });
  }

  const accept = h("input checkbox checkbox-sm", { type: "checkbox", id: "accept" });
  const acceptError = h("small text-error", { id: "e-accept" });
  accept.addEventListener("change", () => { acceptError.textContent = ""; accept.removeAttribute("aria-invalid"); });
  const agreement = mode === "signup" && h("div flex flex-col gap-1", {},
    h("div flex gap-2 items-start text-sm", {}, accept, h("label", { for: "accept" }, "I am 13 or older and accept the terms and privacy notice.")),
    h("div flex gap-3 text-sm pl-7", {}, h("a link link-primary", { href: "#/terms", target: "_blank" }, "Terms"), h("a link link-primary", { href: "#/privacy", target: "_blank" }, "Privacy")),
    acceptError);

  /** For sign-in only "is it filled", so nothing hints at which part is wrong. */
  function check({ name = "", email = "", password = "" }) {
    const found = {
      name: name.trim() ? "" : "Enter your name",
      email: !email.trim() ? "Enter your email" : mode === "signin" || mode === "verify" || controls.email.validity.valid ? "" : "Enter a valid email, like name@example.com",
      password: !password ? "Enter your password" : m.fresh ? passwordProblem(password, email, name) : "",
    };
    for (const f of m.fields) setError(f, found[f]);
    const bad = m.fields.find((f) => found[f]);
    const unaccepted = mode === "signup" && !accept.checked;
    if (unaccepted) {
      acceptError.textContent = "Tick the box to continue";
      accept.setAttribute("aria-invalid", "true");
      accept.setAttribute("aria-describedby", "e-accept");
    }
    if (bad) controls[bad].focus();
    else if (unaccepted) accept.focus();
    return !bad && !unaccepted;
  }

  async function send() {
    const values = Object.fromEntries(m.fields.map((f) => [f, controls[f].value]));
    if (!check(values)) return;
    const { email, password, name } = values;
    if (mode === "signup" || mode === "forgot") {
      const { message } = mode === "signup"
        ? await api("/auth/signup", "POST", { email, password, name, accept: true })
        : await api("/auth/forgot", "POST", { email });
      if (!form.isConnected) return toast(message, "ok"); // the person has moved to another screen
      return view.replaceChildren(shell(icon("mail-check", "!w-12 !h-12 text-primary"), h("h1 text-2xl font-bold", {}, "Check your email"), h("p", {}, message), h("a btn btn-primary", { href: "#/signin" }, "Back to sign in")));
    }
    if (mode === "reset") {
      const { message } = await api("/auth/reset", "POST", { token: tokens.reset, password });
      tokens.reset = null;
      session.user = null;
      toast(message, "ok");
      location.hash = "#/signin";
      return;
    }
    let me;
    if (mode === "verify") {
      try {
        me = await api("/auth/verify", "POST", { token: tokens.verify, password });
      } catch (e) {
        if (e.status !== 401) throw e;
        // the link may already have been used: a normal sign-in covers that
        me = await api("/auth/login", "POST", { email, password }).catch(() => { throw e; });
      }
      tokens.verify = null;
    } else {
      me = await api("/auth/login", "POST", { email, password });
    }
    await onSignedIn(me.name);
  }

  const shell = (...children) =>
    h("div min-h-dvh flex items-center justify-center p-4", {}, h("div view card bg-base-100 text-base-content w-full max-w-md shadow-2xl", {}, h("div card-body gap-3", {}, ...children)));

  const form = h("form flex flex-col gap-3", { noValidate: true, onsubmit: (e) => { e.preventDefault(); busy(form, send); } },
    m.fields.map((f) => h("div flex flex-col gap-1", {}, boxes[f], errors[f])),
    m.fresh && h("div flex flex-col gap-1", {}, bar, strength, h("small opacity-60", {}, "8 or more characters. A few unrelated words make a strong one.")),
    agreement,
    h("button btn btn-primary", { type: "submit" }, m.button));

  const passkey = mode === "signin" && passkeysWork() && h("button btn btn-outline", { type: "button", onclick: (e) => busy(e.currentTarget, async () => {
    const response = await passkeyPrompt("get", await api("/auth/passkey/options", "POST", {}));
    await onSignedIn((await api("/auth/passkey", "POST", { response })).name);
  }) }, icon("key-round"), "Sign in with a passkey");

  view.replaceChildren(shell(
    h("a flex items-center gap-2 font-bold text-primary", { href: "#/welcome" }, icon("compass"), "Trailmate"),
    h("h1 text-2xl font-bold", {}, m.title),
    m.intro && h("p opacity-70", {}, m.intro),
    form,
    passkey,
    h("div flex flex-wrap gap-4", {}, m.links.map((l) => h("a link link-primary text-sm", { href: `#/${l}` }, LINKS[l]))),
    h("a link text-sm opacity-60", { href: "#/explore" }, "Explore the map without an account"),
  ));
}

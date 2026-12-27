// The page behind the emailed password reset link: /reset#<token>.
import { passwordProblem, passwordStrength } from "./password.js";

const $ = (id) => document.getElementById(id);
// after the # the token is never sent to the server, so it cannot land in a log; then it leaves the address bar
const token = location.hash.slice(1);
history.replaceState(null, "", location.pathname);
// another emailed link opened in this tab only changes the part after the #
addEventListener("hashchange", () => location.reload());

const password = $("password");
const again = $("again");
$(token ? "form" : "no-link").hidden = false;

const fail = (field, text) => {
  $("error").textContent = text;
  if (!field) return;
  field.setAttribute("aria-invalid", "true");
  field.focus();
};

for (const field of [password, again]) {
  field.addEventListener("input", () => {
    field.removeAttribute("aria-invalid");
    $("error").textContent = "";
    const level = passwordStrength(password.value);
    $("strength").textContent = level && `Strength: ${level}`;
  });
}
$("show").addEventListener("change", (e) => {
  password.type = again.type = e.target.checked ? "text" : "password";
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  // the server checks again, also against the name and email, which this page does not know
  const why = passwordProblem(password.value);
  if (why) return fail(password, why);
  if (password.value !== again.value) return fail(again, "The two passwords are not the same");
  $("error").textContent = "";
  $("fields").disabled = true;
  let res;
  try {
    res = await fetch("/v1/auth/reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: password.value }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    $("fields").disabled = false;
    return fail(null, "Cannot reach the server. Try again. If the link then counts as used, sign in with the new password.");
  }
  if (res.ok) {
    $("form").hidden = true;
    $("done").textContent = "Password changed. Open the Trailmate app and sign in with the new one.";
    return;
  }
  const answer = await res.json().catch(() => null);
  $("fields").disabled = false;
  fail(res.status === 400 ? password : null, answer?.title ?? "Something went wrong. Try again.");
});

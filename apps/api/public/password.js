// One set of password rules for the server, the phone app and the reset page.
// Length and a blocklist, no forced symbols or capitals (NIST SP 800-63B).
export const MIN_LENGTH = 8;
export const MAX_LENGTH = 200;

// shortcut: a short list of the most guessed bases. Check a breached-password corpus before launch.
const COMMON = ["password", "passw0rd", "qwerty", "qwertyuiop", "letmein", "welcome", "iloveyou", "admin", "abc",
  "abcd", "monkey", "dragon", "football", "cricket", "sunshine", "princess", "trailmate", "india", "goa", "asdfghjkl"];

/** True for a repeated character, a number run, or a common word with digits or symbols around it. */
function guessable(password) {
  const lower = password.toLowerCase();
  if (/^(.)\1*$/.test(lower) || "01234567890123456789".includes(lower) || "98765432109876543210".includes(lower)) return true;
  const core = lower.replace(/^[\d\W_]+|[\d\W_]+$/g, "");
  return core === "" ? lower.length < 12 : COMMON.includes(core);
}

/** Why a new password is refused, or "" when it is acceptable. */
export function passwordProblem(password, email = "", name = "") {
  if (password.length < MIN_LENGTH) return `Password needs ${MIN_LENGTH} or more characters`;
  if (password.length > MAX_LENGTH) return `Password can have at most ${MAX_LENGTH} characters`;
  if (guessable(password)) return "That password is too easy to guess";
  const lower = password.toLowerCase();
  const personal = [email.split("@")[0], name].map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 4);
  if (personal.some((s) => lower.includes(s))) return "Do not use your name or email in the password";
  return "";
}

/** "", "Weak", "Good" or "Strong", for the indicator under a new password. */
export function passwordStrength(password, email = "", name = "") {
  if (!password) return "";
  if (passwordProblem(password, email, name)) return "Weak";
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(password)).length;
  return password.length >= 16 || (password.length >= 12 && kinds >= 3) ? "Strong" : "Good";
}

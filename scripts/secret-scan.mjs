// Scans tracked files and full git history for common secret shapes. CI also runs gitleaks.
// shortcut: regex list, not entropy analysis; widen it when a new provider is added.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERNS = [
  ["AWS access key", /AKIA[0-9A-Z]{16}/],
  ["Google API key", /AIza[0-9A-Za-z_-]{35}/],
  ["GitHub token", /gh[pousr]_[A-Za-z0-9]{36}/],
  ["Slack token", /xox[baprs]-[0-9A-Za-z-]{10,}/],
  ["Stripe live key", /sk_live_[0-9A-Za-z]{16,}/],
  ["Private key block", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["URL with password", /\b(?:postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^:\s/@]+:[^@\s]{3,}@/],
  ["Hard-coded secret", /\b(?:api[_-]?key|secret|token|password)\b\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];
const SKIP = /(^|\/)(package-lock\.json|\.env\.example|scripts\/secret-scan\.mjs)$/;

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
const hits = [];
const scan = (label, text) =>
  text.split("\n").forEach((line, i) => {
    for (const [name, re] of PATTERNS) if (re.test(line)) hits.push(`${label}:${i + 1} ${name}`);
  });

for (const f of git("ls-files", "-z").split("\0").filter((f) => f && !SKIP.test(f))) {
  try { scan(f, readFileSync(f, "utf8")); } catch { /* deleted or binary */ }
}
try {
  const history = git("log", "--all", "-p", "-m", "--no-color", "--", ".", ":!package-lock.json", ":!.env.example", ":!scripts/secret-scan.mjs");
  scan("history", history);
} catch (e) {
  // a repo with no commits has nothing to scan; any other failure must not pass as clean
  if (!/does not have any commits/.test(String(e.stderr ?? e.message))) {
    console.error(`history scan failed: ${e.message}`);
    process.exit(1);
  }
}

if (hits.length) {
  console.error(`Possible secrets found:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("secret scan clean");

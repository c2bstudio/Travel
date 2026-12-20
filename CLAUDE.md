# Trailmate: rules for every change

Read `docs/07-engineering-checklist.md` before writing code. Write the code correct the first time; every item there came from a real review finding.

Hard rules:
- SQL: parameterised queries only ($1, $2). Never build SQL with template strings or `+` (ESLint enforces this).
- Every foreign key has an index; every table with user data has RLS; every `SECURITY DEFINER` function pins `search_path`. `npm run test:db` checks all three.
- Money is integer minor units. Ledger tables are append-only. A row that points at a trip member must also carry the trip id (composite foreign key).
- Never trust client ids, roles, prices or shares. Recompute on the server and check trip membership on every route.
- No secrets in code, logs or git history. `npm run scan:secrets` must pass.
- Docs must match what runs: every command in a plan is runnable, every cost claim names the compute it needs.
- Before any commit: `npm run check`, then a CodeRabbit review. Fix every finding rated medium or above, then review again, before merging. Add each new lesson to the checklist.
- No AI attribution in commits or PRs. Commit as prathap1dev24.
- UI: no pill buttons, no emoji icons (use Lucide).

Global rules that also apply (from the user's global instructions; do not skip):
- Endpoint order: edge (WAF, bot protection on public forms), door (rate limit per IP, user and key in Redis, 429 with Retry-After, 100 KB body limit, timeouts, authenticate before work), Zod `.strict()` validation with caps, authorization on every record (no IDOR, never trust client ids, roles or prices), parameterised SQL, idempotency keys on retryable writes, RFC 7807 errors with request ids, alerts on 400/401/403/429 spikes.
- Security headers on every response (CSP, HSTS, nosniff, Referrer-Policy, frame-ancestors). CORS uses an explicit origin allowlist, never `*` with credentials.
- Cookies `__Host-`, HttpOnly, Secure, SameSite=Lax. Never store tokens in localStorage or sessionStorage. Access tokens about 15 minutes, refresh rotation with reuse detection. Regenerate the session id on login. Same generic message for wrong email and wrong password.
- JWT: Ed25519 or ES256, pin the algorithm, verify `exp`, `iss`, `aud`. OAuth: code flow with PKCE and `state`. Passwords: Argon2id.
- Encryption: TLS 1.3, AES-256-GCM or ChaCha20-Poly1305 at rest, KMS keys, no custom crypto, never MD5, SHA-1, DES or AES-ECB.
- Code quality: handle every failure path (network, null, timeout), no N+1 queries, paginate lists, cover empty, loading and error states, commit lockfiles, pin versions, check a package before adding it.
- Pre-push gate: secret scan clean including history, lint, types and tests, dependency audit, migration dry run (`npm run test:db`), no debug endpoints or PII in logs, auth on every new route, API docs and `.env.example` updated, accessibility check on changed screens, risky changes behind a feature flag.
- CodeRabbit is free-only: use the CLI (`coderabbit review --agent`) or the `/coderabbit:code-review` skill. Ask before anything billed (usage-billed PR reviews, Agent, Deep Scan, security scans, verify jobs, code tasks, `--use-credits`).
- Client-facing text (emails, messages, proposals) goes through the humanizer skill first.

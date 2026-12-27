# Sign-in: scenarios, security levels and environments

Status words: **Done** (built and tested), **Open** (needed before real users), **Later**.

## Password rules

- 8 to 200 characters. No forced capitals or symbols.
- Refused: common passwords with digits or symbols around them, one repeated character, number runs, and passwords containing the person's name or email name (4 letters or more).
- Indicator: **Weak** (refused), **Good** (accepted), **Strong** (16 or more characters, or 12 or more with three kinds of character).
- One rule file for server, phone app and reset page: `apps/api/public/password.js`.

## Scenarios

| Scenario | What the person sees | Status |
|---|---|---|
| Sign in, empty fields | "Enter your email" / "Enter your password" under each field | Done |
| Sign in, wrong password, unknown email, bad format or unconfirmed account | "Email or password is incorrect" | Done |
| Sign up, missing name, bad email or weak password | A message under each field, cursor moves to the first | Done |
| Sign up with an email that already has an account | Same "check your email" answer as a new one | Done |
| Sign up again before confirming | New code, new password replaces the old one | Done |
| Sign-up code older than 1 hour or already used | "That code or password is incorrect" | Done |
| Forgot password | Same answer whether or not the account exists | Done |
| Reset link used twice or older than 1 hour | "That reset link is used or expired. Ask for a new one" | Done |
| Reset with a weak password | Refused, and the link still works | Done |
| Password changed | Every device is signed out | Done |
| Show or hide the password | Button beside the field | Done |
| Too many tries | "Too many requests, try again shortly" | Done |
| Server unreachable | "Cannot reach the server" | Done |
| Session idle 24 hours or older than 7 days | Asked to sign in again | Done |
| Real email delivery | Codes and links are only printed in the server log today | **Open** |
| Lockout cannot be used against a real user (10 tries per email per 5 minutes) | Needs per-device delays | **Open** |
| Breached-password check against a full list | Short built-in list today | **Open** |
| Alerts on repeated failures | None yet | **Open** |
| Phone app: strength indicator, forgot password, clearer confirmation step | Server rules already apply | **Open** |
| Change password while signed in, sign out everywhere, delete account | Not built | Later |
| Passkeys, Google sign-in, two-step sign-in | Not built | Later |

## Security levels

| Item | Today | Before production |
|---|---|---|
| Password storage | Argon2id, 19 MiB, 2 passes, 16-byte salt (OWASP minimum) | Same |
| Session token | 256-bit random, only its SHA-256 is stored | Same |
| Web cookie | `__Host-`, HttpOnly, Secure, SameSite=Lax | Same |
| Phone token | Android keystore, never sent to web pages | Same |
| Email links | 256-bit random, hashed, single use, 1 hour | Same |
| In transit | Plain HTTP on this computer only | TLS 1.3 only, HTTP redirects, HSTS |
| At rest | Local Docker volume, not encrypted by the app | Encrypted database and backups at the host |

## Routes

All take JSON. `POST /v1/auth/signup {email,password,name}`, `POST /verify {token,password}`, `POST /login {email,password}`, `POST /forgot {email}`, `POST /reset {token,password}`, `POST /logout`, `GET /me`.

## Environments

| | Local | UAT (staging) | Production |
|---|---|---|---|
| Purpose | Building | Owner tests and approves | Real users |
| Database and secrets | Own | Own | Own |
| Data | Test data | Test data only, never a copy of production | Real |
| Deploys from | Working branch | `main` | The exact build approved in UAT |

Release steps: finish a phase, pass `npm run check`, `npm run test:api`, `npm run test:db` and the code review, deploy to UAT, the owner tests, the owner approves, deploy the same build to production.

**Open:** UAT and production are not hosted yet. Choosing and creating them needs accounts and possibly money, so it needs the owner's approval. Email delivery and TLS come with that step. Until then, UAT means testing on the local server.

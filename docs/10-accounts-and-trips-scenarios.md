# Phase 2, accounts and trips: scenarios and what is left

The screens and the "browser" checks below belong to the web app, which has since been removed. The server rules still apply.

Sign-in, sign-up and password reset are in [08-sign-in-scenarios.md](08-sign-in-scenarios.md).

## Account

| Scenario | Result | Checked by |
|---|---|---|
| Change password with the wrong current one | "Your current password is incorrect"; you stay signed in | API test, browser |
| Change to a weak password | Refused with the reason | API test, browser |
| Password changed | Other devices signed out, this one stays; pending reset links stop | API test, browser |
| Sign out on every device | All sessions end | API test, browser |
| Delete account | Password asked again, then a confirmation; personal data removed | API test |
| Delete account, shared trip | The trip passes to the member who joined first; bills stay under "Former member" | API test |
| Delete account, trip nobody else can sign in to | Trip and its bills are deleted | Code review |
| Five wrong password confirmations in 5 minutes | "Too many requests" | Code review |

## Trips

| Scenario | Who | Result | Checked by |
|---|---|---|---|
| Rename, delete | Owner | Delete asks first and removes all bills | API test, browser |
| Invite code | Owner | Lasts 30 minutes, 2 days or 7 days; works once | API test, browser |
| Add a person without an account | Owner | Up to 50 people | API test, browser |
| Remove a person | Owner | Refused if they are in any bill or payment | API test, browser |
| Leave | Member | Same rule; the owner cannot leave | API test |
| Plan: add, change day, move up or down, remove | Any member | Up to 200 stops | API test, browser |
| Anyone outside the trip, on every trip route | | "Not found" | API test |
| Signed out, on every trip route | | "Sign in first" | API test |

## Routes added

`POST /v1/account/password {current,password}`, `POST /account/sign-out-everywhere`, `POST /account/delete {password}`, `PATCH` and `DELETE /v1/trips/:id`, `DELETE /trips/:id/members/:memberId`, `PATCH` and `DELETE /trips/:id/items/:itemId {day, move}`, `POST /trips/:id/invite {minutes}`.

## Left open for this phase

| Item | Needs |
|---|---|
| Google sign-in | A Google Cloud client and the live domain |
| Passkeys | A passkey library and the live domain to bind them to |
| Bot check on sign-up and join | A Cloudflare Turnstile key |
| Travel time between stops | A routing service |
| Email when a password changes or an account is deleted | Email delivery |
| Transfer ownership by choice; rename a person without an account | Not built |
| Switching trips very quickly while a delete or remove is still saving can show the older view until you reopen the trip (minor, from review) | Track pending loads |

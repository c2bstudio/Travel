# Where each planned phase stands (2026-12-23)

"Needs" means it cannot be done on one computer: it takes hosting, a paid or registered key, an account, or other people.

| Phase | Built and tested locally | Waiting |
|---|---|---|
| 0 Foundation | Workspaces, shared money, split and ranking code, CI file, pre-push gate, secret scan | Branch protection is a repository setting |
| 1 Discover | OpenStreetMap import, search, filters, suggestions, photos | Google ratings (billed key); weekly refresh and shared cache (hosting) |
| 2 Accounts and trips | Email and password, passkeys (server only), sessions, trips, invites with expiry, guests, day plan | Google sign-in and Turnstile (keys); real email sending |
| 3 Expenses | Four split modes, other currencies with your own rate, void, balances, settle up, UPI link | Automatic exchange rates were left to the person entering the bill; five-person trial |
| 4 Mobile and offline | Sign-in, places, trips, offline copy of trips, bills sent later, offline map areas, offline place search and Emergency list | See below |
| 5 Harden and launch | Data export and deletion, consent, draft privacy notice and terms, review reporting, retention job, health check, runbook, restore drill, load test | DAST and pen test (hosted copy), lawyer review, tabletop exercise, beta, store release |

## Phone app: what differs from the plan

- Offline maps use the map library's own saved areas instead of our own map pack files, so no file hosting is needed.
- Bills made offline are queued and replayed with their own ids, instead of a separate sync service. A bill sent twice is recorded once.
- Passkeys on the phone need a real web domain.
- Passkeys are not in the phone app. The server routes for them stay, unused.
- The web app was removed: the server keeps the password reset page, `/privacy` and `/terms`.

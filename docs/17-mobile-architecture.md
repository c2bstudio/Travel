# Android app: technical architecture

Written 23 December 2026 against branch `feat/ux-redesign`. Every part is marked **built**, **phase N** (planned) or **needs hosting**. Flows with screens are in [18](18-user-flows.md); the build order is in [19](19-mobile-implementation-plan.md).

## 1. Scope

**Functional:** sign up and in, preferences, discover on a map and list, search, filters, place details and reviews, day plan, trips, invites, bills, balances, UPI settle up, saved places, offline areas, emergency list, profile, security, data export, account deletion.

**Not in scope:** iOS, bookings, moving money (the UPI app does that), end-to-end encryption, chat.

**Targets** (none measured on a phone yet):

| Measure | Target |
|---|---|
| Cold start to first screen | under 2 s |
| Screen with cached data | under 100 ms |
| Server p95, excluding Google and Wikimedia | under 300 ms |
| Animations | 60 fps on the native or UI thread |
| With no signal | trips, queued bills, saved areas, emergency list |
| Availability once hosted | 99.5% a month (about 3.6 hours down) |

## 2. Estimates

Assumed: 30% of monthly users active a day, 40 requests each, peak 5 times average, 5 app starts each.

| Monthly users | Requests a day | Average / peak a second | Encrypted sessions a day | Live session keys (1 h) at peak |
|---|---|---|---|---|
| 1,000 | 12,000 | 0.14 / 0.7 | 1,500 | about 300 |
| 10,000 | 120,000 | 1.4 / 7 | 15,000 | about 3,000 |
| 100,000 | 1,200,000 | 14 / 70 | 150,000 | about 30,000 |

- **Database:** about 50 KB per user a year, so 5 GB a year at 100,000 users, plus place listings.
- **Traffic:** at 20 KB an answer, 1.2 million requests a day is about 24 GB a day before caching. Photos come from Wikimedia, map tiles from Google or OpenFreeMap, so neither is on our bill for bandwidth.
- **RSA cost:** about 7 ms of server CPU per new session (measured on the development computer). 150,000 a day is about 18 CPU minutes a day.
- **Session keys:** about 200 bytes each. 30,000 is 6 MB.

## 3. System

```mermaid
flowchart LR
  subgraph Phone
    UI[Screens and motion] --> Data[API client and cache]
    Data --> Keys[Keystore: session token]
    Data --> Files[Offline copy and outbox]
  end
  Data -->|TLS 1.3, pinned| Edge[CDN and firewall]
  Edge --> API[API, 2 or more instances]
  API --> Redis[(Redis: limits, session keys)]
  API --> DB[(Postgres 17 + PostGIS)]
  DB --> Standby[(Standby and backups)]
  API --> Google[Google Places]
  API --> Nominatim[OpenStreetMap search]
  API --> Wiki[Wikimedia photos]
  API --> Queue[Job queue] --> Mail[Email service]
  UI --> Tiles[Map tiles]
```

| Part | Today | Planned |
|---|---|---|
| Phone app | **built:** plain screens for sign-in, trips, places, offline map | style D, phases 1 to 5 |
| API | **built:** one Node process (Hono) on one computer | two instances (needs hosting) |
| Database | **built:** Postgres in Docker, row-level security | managed, with standby (needs hosting) |
| Rate limits, session keys | in the API's memory | Redis before a second instance |
| Edge, pinning, passkeys | none | needs a domain |
| Email | link printed to the console | mail service (needs hosting) |
| Queue | none | added with the mail service |

## 4. The phone app

```
apps/mobile/
  App.tsx              providers, font loading, navigator
  src/theme.ts         style D colours, type, spacing, radius
  src/ui/              buttons, fields, chips, rows, tiles, motion
  src/nav/             stacks, floating bottom bar, linking
  src/screens/auth/    splash, welcome, sign up, check email, sign in, forgot, onboarding
  src/screens/...      one folder per phase: explore, trips, offline, profile
  src/api.ts           requests, errors, encrypted session
  src/outbox.ts        offline copy and queued writes
packages/shared/       money, split, balances, hours, ranking, the encryption envelope
```

**Layers:** screens hold view state only; `api.ts` is the only code that talks to the server; `outbox.ts` is the only code that writes offline files.

**Navigation**

```mermaid
flowchart TD
  Splash --> Signed{signed in?}
  Signed -- no --> Welcome
  Welcome --> SignUp --> CheckEmail --> SignIn
  Welcome --> SignIn --> Forgot
  SignIn --> Prefs{preferences saved?}
  Prefs -- no --> Onboarding --> Tabs
  Prefs -- yes --> Tabs
  Signed -- yes --> Tabs
  Tabs --> Explore[Explore: list, search, filters, place, reviews, day plan]
  Tabs --> Trips[Trips: new, invite, trip, add bill, settle up]
  Tabs --> Offline[Offline: areas, emergency]
  Tabs --> Me[Me: saved, security, delete, credits]
```

Signed-out and signed-in screens are separate navigators, so the back button can never return to a signed-in screen after sign-out. The stack is the platform's own (`@react-navigation/native-stack`), so transitions run off the JavaScript thread.

**State:** server data lives in the API cache (memory, then the offline file). Screen state stays in the screen. The only global state is who is signed in.

## 5. The server

Request order for every `/v1` route:

1. Request id, security headers.
2. Body limit 100 KB.
3. Cross-site check: a changing request with a cookie or an `Origin` must come from our own pages.
4. **Envelope (phase 1):** an `application/jose` body is opened, checked and replaced with its JSON; the answer is sealed with the same key.
5. Rate limit per IP, then authentication, then a per-user limit.
6. Zod `.strict()` validation with caps.
7. Membership and ownership checks; SQL with parameters only; user data through `asUser`, so row-level security applies.
8. Errors as RFC 7807 with the request id and only messages we wrote.

| Module | Holds |
|---|---|
| `auth.ts`, `passkeys.ts`, `account.ts` | sign-up, sessions, reset, passkeys, password, export, deletion |
| `discover.ts`, `search.ts`, `places.ts`, `photos.ts`, `google.ts` | places |
| `trips.ts` | trips, members, day plan, bills, settlements |
| `envelope.ts` (phase 1) | the encrypted session |
| `retention.ts` | daily clean-up |

## 6. Data

```mermaid
erDiagram
  users ||--o| user_credentials : has
  users ||--o{ sessions : has
  users ||--o{ passkeys : has
  users ||--o| user_preferences : has
  users ||--o{ saved_places : keeps
  users ||--o{ reviews : writes
  places ||--o{ reviews : gets
  places ||--o{ saved_places : in
  trips ||--o{ trip_members : has
  trips ||--o{ trip_items : plans
  places ||--o{ trip_items : visited
  trips ||--o{ expenses : has
  expenses ||--|{ expense_splits : divided
  trips ||--o{ settlements : records
```

- Money is integer minor units. Expenses, splits and settlements are append-only.
- A row that names a trip member also carries the trip id (composite foreign key).
- `places.google_place_id` may be kept; Google ratings and reviews are never stored. `google_usage` counts paid calls per day.
- Full definitions: `db/schema.sql` and `db/migrations/`.
- Every table has `created_at` and `updated_at` (set by the database). Rows older than migration 009 show the time it ran.
- `audit_log` records sign-ins and account changes (action names only) and is trimmed after one year. Trip and money changes are not logged in it yet.
- Deleting a trip, stop, review or saved place sets `deleted_at`; the daily clean-up removes it after 30 days. Account deletion still removes rows at once.

**Scaling:** indexes (already on every foreign key, plus a geographic index), then a bigger server, then a read replica for place search. No sharding at these sizes.

**On the phone**

| Data | Where | Protection |
|---|---|---|
| Session token | Android Keystore (`expo-secure-store`) | hardware-backed where the phone has it |
| Trips and queued bills | app-private file | AES-256-GCM, key in Keystore |
| Saved public places | app-private file | public map data |
| Session encryption key | memory only | gone when the app closes |

## 7. Encrypted session (phase 1)

TLS already encrypts everything. This second layer keeps the bodies with passwords, bills, payments, balances and UPI ids unreadable to anything that can read inside TLS: a proxy, a logging layer, or a certificate someone installed on the phone. It is not end-to-end: the server reads the data.

**What it does not protect.** The session token travels as a header. Whoever can read inside TLS can take it and ask the server for the trips themselves, balances and UPI ids included, until the session is signed out or expires. The layer only stops passive reading of bodies (logs, traces) and keeps the password from them. Certificate pinning (phase 6, needs the domain) makes reading inside TLS much harder. It does not help if the token leaks from a log or at the server's own TLS endpoint, and it does not tie the token to the encrypted session.

```mermaid
sequenceDiagram
  participant A as App (holds server public key)
  participant S as Server (holds private key)
  A->>A: make a random AES-256 key K
  A->>S: POST /v1/session-key, JWE RSA-OAEP-256 {K}
  alt cannot open it
    S-->>A: 400, app shows "Update the app"
  else
    S->>S: keep K under a new id for 1 hour
    S-->>A: JWE dir with K {id, expiresIn, server time}
  end
  A->>S: POST /v1/auth/login, JWE dir, kid=id
  alt id unknown or expired
    S-->>A: 409 key-expired
    A->>S: new session key, then send once more
  else stale time, repeated id or wrong path
    S-->>A: 400, nothing is done
  else
    S-->>A: JWE dir with K, same message id
  end
```

**Format:** JWE compact serialisation (RFC 7516), content encryption `A256GCM`, 96-bit random IV, 128-bit tag, protected header as additional data.

| Header | Meaning |
|---|---|
| `alg` | `RSA-OAEP-256` for the key exchange, `dir` afterwards. Nothing else is accepted |
| `enc` | `A256GCM` |
| `kid` | the session key id (the exchange has none: the server tries its current, then its previous key) |
| `iat` | seconds, corrected by the server's time; accepted within 5 minutes |
| `jti` | random per message; a repeat is refused |
| `htm`, `htu` | method and path, so a message cannot be moved to another route |
| `rsp` | set by the server on answers, so a request cannot be played back as an answer |

The app checks that an answer carries its own `jti` and `rsp`. Without that, a recorded answer could be replayed to it.

**Keys:** RSA 3072. The private key is `SERVER_RSA_PRIVATE_KEY` in the server's environment (a KMS or secret store once hosted). `SERVER_RSA_PRIVATE_KEY_PREVIOUS` is also accepted, so a key can be rotated without breaking installed apps: ship the new public key in an app update, keep the old private key until old versions are gone. `npm run keys:new` makes a development pair.

**Failure rules:** the app never falls back to sending a password unencrypted. If the server has no key configured, the exchange fails and the app says sign-in is unavailable.

**Limits:** session keys live in one process, so a restart or a second instance costs one extra exchange; move them to Redis with the rate limits before running two. The key list is capped at 10,000, oldest dropped first. A forced app update is the only way to replace a leaked server key.

**Libraries:** `node:crypto` on the server; `node-forge` (RSA-OAEP with the public key only) and `expo-crypto` (native AES-GCM, secure random) on the phone.

## 8. API

Base `/v1`, JSON, errors as `application/problem+json`. "User" means a session token or cookie.

| Method and path | Auth | Limit | Purpose | State |
|---|---|---|---|---|
| `POST /session-key` | none | 30/min IP | encrypted session | phase 1 |
| `POST /auth/signup` | none | 5/min IP, 3/5 min email | `email, password, name, accept` → 202 | built |
| `POST /auth/verify` | none | 10/min IP | `token, password` → name, id, token | built |
| `POST /auth/login` | none | 10/min IP, 10/5 min email | `email, password` → name, id, token | built |
| `POST /auth/forgot` | none | 5/min IP, 3/5 min email | `email` → 202, same answer for all | built |
| `POST /auth/reset` | none | 10/min IP | `token, password` (reset page) | built |
| `POST /auth/logout`, `GET /auth/me` | user | 120/min user | | built |
| `POST /auth/passkey/options`, `POST /auth/passkey` | none | 20 and 10/min IP | passkey sign-in | built, no client uses it; needs a domain |
| `/account/passkeys` (GET, POST, DELETE `:id`) | user | password again to add | | built, no client uses it |
| `POST /account/password`, `/sign-out-others`, `/sign-out-everywhere`, `/delete`; `GET /account/export` | user | 5 re-checks/5 min | | built |
| `GET /discover` | none | 60/min IP | ranked places near a point | built |
| `GET /suggest`, `GET /search` | none | 180 and 30/min IP | type-ahead, place names | built |
| `GET /places/near`, `GET /places/:id`, `GET /places/:id/photo` | none | 120, 120, 240/min IP | details and photo | built |
| `GET /places/:id/google` | user | 30/min IP, 40/day user, 220/day total | rating, hours, reviews | written, not yet proven with a real key |
| `GET, PUT /me/preferences` | user | 120/min | onboarding answers | built |
| `GET /me/summary`, `/me/saved`; `PUT, DELETE /me/saved/:id` | user | 60 saves/min | | built |
| `GET /me/places/:id`, `PUT, DELETE /me/places/:id/review`, `POST /me/reviews/:id/report` | user | 10 reviews/min, 10 reports/h | the GET also lists your trips that hold the place | built |
| `GET, POST /trips`; `GET, PATCH, DELETE /trips/:id` | member (owner to change) | 10 new/min | PATCH takes a name, or both dates (60 days at most) | built |
| `POST /trips/:id/invite`, `POST /join`, `POST /trips/:id/guests` | member | 10 joins/min | | built |
| `GET /account/sessions`, `DELETE /account/sessions/:id` | user | 120/min | signed-in devices; only your own rows match | built |
| `POST /account/export` | user | 5/hour | the data download, sealed (`GET` also answers, no client uses it) | built |
| `POST /trips/view`, `POST /trips/:id/view` | member | 120/min | the app's reads of money and UPI ids, sealed | built |
| `DELETE /trips/:id/members/:memberId`, `PUT /trips/:id/upi` | owner, self | | | built |
| `POST /trips/:id/items`; `PATCH, DELETE …/:itemId` | member | | day plan | built |
| `POST /trips/:id/expenses`, `…/:expenseId/void`, `POST /trips/:id/settlements` | member | client id makes a retry safe | ledger | built |

Status codes: 400 bad input, 401 no or ended session, 403 refused, 404 not there or not yours, 409 conflict or encrypted session expired, 413 too large, 429 with `Retry-After`.

## 9. Offline and sync

**Built:** reads keep a copy and fall back to it; a new bill is kept in an outbox with its own id and sent when the connection returns, so sending twice records it once; refused bills are named to the user; signing in as someone else erases the copy; saved map areas and their places survive sign-out.

The offline file is encrypted (AES-256-GCM, key in the keystore). The offline screen counts unsent bills and lists the nearest saved help.

There is no general two-way sync. The only offline write is a bill, which never conflicts because the ledger is append-only.

## 10. Speed and caching

| Data | Phone | Server |
|---|---|---|
| Place lists and details | show the copy, refresh behind it, 10 min | `ETag`; Redis 5 min for busy areas (needs hosting) |
| Photos | disk cache, 30 days | the looked-up answer is stored in the database |
| Trips and balances | offline copy, refreshed on open and after writes | never cached between users |
| Google ratings and reviews | never stored | never stored |
| Map tiles | map library cache and saved areas | none |

Lists come in pages of 20 (**phase 2**; `/discover` returns one capped list today). Skeletons, not spinners. Images sized to the screen.

## 11. Reliability, monitoring, release

- **Timeouts:** phone requests 10 s; Google 5 s; database statement 5 s, connection 3 s.
- **Degrading:** no Google key or quota → the app shows our own data; mail down → the answer stays the same and the failure is logged.
- **Monitoring (needs hosting):** crash and error reporting on both sides, request times, `/healthz` uptime, alerts on failed sign-ins, 401/403/409/429 spikes and the Google daily budget. Logs carry a request id and no personal data.
- **Backups:** restore drill `npm run drill:restore`; targets 24 h of data at most lost, 4 h to restore.
- **Release:** test (UAT) copy first, then live. Server: keep the previous version ready. App: staged rollout on Play, 10% first. The server must stay compatible with the last released app.
- **Kill switches:** remove the Google key to stop paid calls.

## 12. Testing

| Level | What | Command |
|---|---|---|
| Unit | money, splits, balances, hours, ranking, envelope | `npm test` |
| API and database | every route against real Postgres, access rules, encrypted session refusals | `npm run test:api`, `npm run test:db` |
| Types and lint | all workspaces | `npm run check` |
| Phone | scripted checks on an emulator, then your phone | [15-test-list.md](15-test-list.md) |
| Load | discover path | `npm run load:test` |

## 13. Tradeoffs and risks

| Choice | Cost accepted |
|---|---|
| RSA and AES on top of TLS | an extra round trip per app start, more code, unreadable request logs |
| Our own server public key in the app | a leaked key needs an app update |
| One API process for now | a restart signs nobody out but drops session keys and rate counters |
| Platform navigation and built-in animation first | shared-element and sheet gestures wait for Reanimated in phase 2 |
| Google data never stored | every place view costs a call, capped at 220 a day |

**Fails first at 10x:** the Google daily cap, then place ranking in dense areas (500 nearest are ranked), then memory-held limits across instances.

## 14. Design score

Eight checks: requirements, estimates, redundancy, database scaling, caching, queues, monitoring, deployment. **Score 8 of 10** as it stands: redundancy and queues are designed but not running, and both need hosting.

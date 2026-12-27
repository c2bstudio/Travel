# Android app: implementation plan

The Android app is the product. There is no web app: the server has only a password reset page, `/privacy` and `/terms`. Screens are drawn first and approved before any app code. This is the summary; detail is in [17](17-mobile-architecture.md), [18](18-user-flows.md) and [19](19-mobile-implementation-plan.md).

## 1. Requirements

**Does:** sign up and in, preferences, explore on a map and as a list, search, filters, place details with reviews, day plan, trips, invites, bills, balances and UPI settle up, saved places, offline maps with an emergency list, profile, security, data download, account deletion.

**Targets** (to be measured on a mid-range phone, none measured yet):

| Measure | Target |
|---|---|
| Cold start to first screen | under 2 s |
| A screen with cached data | under 100 ms |
| Server response, p95, excluding Google and Wikimedia | under 300 ms |
| Animations and gestures | 60 fps, on the UI thread |
| Works with no signal | trips, queued bills, saved areas, emergency list |

## 2. Size estimate

Assumed: 30% of monthly users are active on a day, 40 requests each, peak 5 times the average, 5 app sessions each.

| Monthly users | Requests a day | Average / peak per second | New encrypted sessions a day |
|---|---|---|---|
| 1,000 | 12,000 | 0.14 / 0.7 | 1,500 |
| 10,000 | 120,000 | 1.4 / 7 | 15,000 |
| 100,000 | 1,200,000 | 14 / 70 | 150,000 |

Storage, assuming 50 KB of trips, bills and reviews per user a year: about 5 GB a year at 100,000 users, plus place listings. One Postgres server holds this.

## 3. Architecture

```mermaid
flowchart LR
  App[Android app] -->|TLS 1.3, pinned| Edge[CDN and firewall]
  Edge --> API[API servers, 2 or more]
  API --> Redis[(Redis: limits, session keys, hot lists)]
  API --> DB[(Postgres + PostGIS)]
  DB --> Replica[(Read replica)]
  API --> Google[Google Places]
  API --> Queue[Job queue] --> Workers[Photo lookup, email, clean-up]
  Workers --> Wiki[Wikimedia]
  Workers --> DB
  App --> Maps[Google map tiles]
  App --> OSM[Offline map tiles]
```

**Database scaling:** indexes and a bigger server first, then a read replica for search and place reads. No sharding at these sizes.
**Redundancy:** two API instances, managed Postgres with a standby and daily backups, Redis that may be lost without losing data.
**Deploy:** test (UAT) copy first, then live, rolled out gradually, with the previous version ready to restore. The app is released to a small share of users first.
**Monitoring:** error and crash reporting, request times, uptime check on `/healthz`, alerts on failed sign-ins, 401/403/429 spikes and the Google call budget.

## 4. Speed and caching

| Data | On the phone | On the server |
|---|---|---|
| Place lists and details (ours) | show the copy at once, refresh behind it; 10 min | `ETag`; Redis 5 min for popular areas |
| Photos | disk cache, 30 days | stored answer in the database |
| Trips, bills, balances | encrypted copy, refreshed on open and after each change | never cached between users |
| Google ratings and reviews | **never stored** (Google's terms) | **never stored**; only the place id |
| Map tiles | the map library's cache; saved areas | n/a |

Also: lists come in pages of 20; the next page and a tapped place are fetched early; skeletons instead of spinners; images sized to the screen; writes show at once and roll back if refused.

## 5. Security and encryption

| Where | What |
|---|---|
| Network | TLS 1.3 only, certificate pinning (needs the domain) |
| Sensitive requests and replies | JWE: RSA-OAEP-256 (3072-bit) wraps an AES-256-GCM key |
| Session token on the phone | Android Keystore |
| Offline copy on the phone | AES-256-GCM, key in Android Keystore |
| Server, at rest | disk encryption; UPI ids encrypted per field with a KMS key; encrypted backups |
| Passwords | Argon2id (already in place) |
| App lock | fingerprint or face before balances and payment |
| Sign-in | email and password, passkey (needs the domain), Google (free, later) |

**How RSA is used.** The app carries the server's public key. When it starts, it makes a random AES key, sends it once wrapped with RSA, and then encrypts sensitive bodies with AES: sign-in, password change, UPI id, bills, balances and data export. Unwrapping took 7 ms on this computer and encrypting 20 KB took 0.06 ms, so the cost is about one RSA step per session.

**What it does and does not add.** TLS already encrypts everything. This extra layer keeps passwords, bills and other sensitive bodies from being read in proxy logs or traces. It does not stop someone who intercepts TLS from taking the session token and reading the trips with it (certificate pinning makes that much harder, it does not end it). It is not end-to-end: the server can read the data, which it must to add up balances. Public place data is left to TLS so that it can be cached. The format is the standard one (JWE), not a home-made protocol, and two keys are accepted at once so they can be rotated.

## 6. Look and motion

**Chosen style: D, Tropical Pop** (boards `X-pop-01` to `X-pop-33` on the design canvas).

| Token | Value |
|---|---|
| Violet (main actions, active tab) | `#4733c9` |
| Berry (text) / muted text | `#1d1650` / `#56507e` |
| Card / line | `#f1efff` / `#e4e0f7` |
| Tile colours | tangerine `#ff7a2f`, mint `#c4f0dd`, yellow `#ffe36e`, pink `#ffd3e2` |
| Danger | `#c2255c` |
| Font | Outfit, weights 400 to 800 |
| Corners | cards 24, buttons 18, no pill shapes |
| Bottom bar | four separate 64 px square buttons, floating |

Two rules for the build, where the mockups fall short:
- Text on tangerine is berry, not white: white is about 2.6:1, below the 4.5:1 needed for small text.
- The bottom bar shows icons only, so each button needs a spoken label for screen readers.

| Where | Effect | Time |
|---|---|---|
| Between screens | slide in from the right, back slides out | 280 ms |
| Card to place details | photo grows into the header | 320 ms |
| Filters, day plan, search results | bottom sheet that follows the finger | spring |
| Lists | items rise in one after another | 40 ms apart |
| Map | pins drop, the camera glides to a choice | 400 ms |
| Buttons | press down slightly, light vibration on save and settle | 90 ms |
| Loading | skeleton shimmer | loop |
| Bill saved, trip settled | tick draws itself | 500 ms |

Animations turn off when the phone asks for reduced motion.

## 7. Tools

Expo with a development build, React Navigation (native stack), built-in animations first and Reanimated from phase 2, `expo-image`, `react-native-maps` (Google), MapLibre (offline only), `node-forge` and `expo-crypto` for the encrypted session. Each is checked for version, licence and known problems before it is added.

## 8. Phases

| Phase | Work | Done when |
|---|---|---|
| 0 | These screens | you approve them |
| 1 | Navigation, design system, motion, sign-in screens, encrypted session | sign-in works on a phone with JWE |
| 2 | Explore map and list, search, filters, place details, Google details with a daily limit | a place opens with rating, hours and reviews |
| 3 | Day plan, trips, invites, bills, balances, settle up | two phones split a bill |
| 4 | Offline areas, emergency list, encrypted offline copy, queued writes | airplane-mode checks pass |
| 5 | Profile, passkeys, app lock, data download, deletion | every screen in the list works |
| 6 | Speed measurement, security review, accessibility check, store listing | targets in section 1 met |

One pull request per phase.

## 9. Design check

| Question | Answer |
|---|---|
| Requirements listed | yes |
| Size estimated | yes, on stated assumptions |
| No single point of failure | **not yet**: today it is one computer with no hosting |
| Database scaling stated | yes |
| Caching stated | yes |
| Slow work queued | planned, not built |
| Monitoring planned | yes |
| Deployment planned | yes |

Score: 9 of 10. The missing point is redundancy, which needs hosting.

## 10. Waiting on you

- Google billing and two keys: Places API (New), and Maps SDK for Android.
- A domain and hosting: needed for certificate pinning, passkeys and release.
- A Google Play account before release.

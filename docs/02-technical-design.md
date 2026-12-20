# Trailmate: technical design

Working name. Diagrams referenced here are in [`diagrams/`](diagrams/) (open the HTML files in a browser).

## 1. Goals and non-goals

**Goals**
- Replace "search Google Maps, open 40 tabs, compare stars" with a ranked shortlist per category and area.
- Cover travel logistics in one place: attractions, food, stays, cottages, petrol, EV charging, hospitals, pharmacies, ATMs.
- Plan a trip with a group and split costs with a ledger the whole group trusts.
- Work with no network: maps, saved places, emergency lookup and the expense ledger.

**Non-goals for v1:** booking and payments inside the app, turn-by-turn offline navigation, social feed, a native review moderation team.

## 2. Data sourcing and licensing (decides the architecture)

| Source | Use | Storable? | Cost |
|---|---|---|---|
| OpenStreetMap (Overpass, Geofabrik extracts) | POI base for all categories, esp. petrol, hospitals, pharmacies, ATMs | Yes, ODbL: attribute and share-alike on the derived database | Free |
| Google Places API (New) | Live ratings and review counts for attractions, food, stays | `place_id` yes; lat/lng only 30 days; ratings and reviews no | Per request, see costs doc |
| First-party reviews and saves | Long-term ranking signal | Yes | Free |
| Protomaps / MapTiler vector tiles | Base map and offline packs | Per licence | Free self-hosted, or MapTiler plan |

**Scraping is excluded.** It breaks the Google Maps terms, risks IP blocks and legal exposure, and an app depending on it can be pulled from the stores. The Apify Google Maps actor is acceptable only for private research.

**Caching rule used in this design:** the database stores OSM data, `google_place_id` and our own computed `own_score`. Google name, rating, review text and photos are fetched live and held at most in short-lived memory for pagination. Confirm the current Service Specific Terms before launch (see checklist, item L1).

**Cost shape:** one Nearby Search or Text Search request returns up to 20 places with ratings. Use one request per category and area. Do not call Place Details per result: that is about 20x the cost.

## 3. Architecture

See `01-architecture.html`.

| Component | Responsibility |
|---|---|
| Expo app (iOS, Android) | UI, MapLibre map, local SQLite, offline pack manager, sync queue |
| Next.js web | Same features, public SEO pages for destinations, shareable trip links |
| API (Hono on Node) | Auth, validation, rate limits, discover, trips, ledger, sync, pack requests |
| Postgres + PostGIS | Source of truth: places, trips, ledger, pack metadata |
| Redis | Rate limits, short-lived ranked-list cache, job locks |
| Object store (R2) | PMTiles base map, per-region packs, POI packs; zero egress fees |
| Workers | OSM ingest, score refresh, pack builder, data purge jobs |
| AI gateway | Review summaries and itinerary hints; grounded on stored place ids only |

**Monorepo layout**
```
trailmate/
  apps/mobile        Expo + TypeScript
  apps/web           Next.js (App Router)
  services/api       Hono API
  services/workers   BullMQ or Vercel Queues consumers
  packages/shared    Zod schemas, ranking(), splitEngine(), money utils (pure, 100% unit tested)
  packages/db        migrations (schema.sql is the baseline), typed queries
  infra/             IaC, tile build scripts
```

## 4. Ranking

A raw 4.9 from 12 reviews must lose to 4.6 from 3,000. Bayesian average:

```
bayes = (v / (v + m)) * R + (m / (v + m)) * C
```
`R` place rating, `v` review count, `C` category mean in the region, `m` prior weight (default 60).

```
score = w1*norm(bayes) + w2*recency + w3*review_spread + w4*photo_signal
      + w5*distance_decay + w6*open_now + w7*first_party_signal
```

| Category | Dominant weights |
|---|---|
| attraction, restaurant | bayes, recency, photo_signal |
| stay, cottage | bayes, review_spread, price fit |
| petrol, ev_charging | distance_decay, open_now (24x7), fuel/charger availability tags |
| hospital, pharmacy | distance_decay, open_now, tag `emergency=yes` |

Rules: weights are config per category, versioned, and covered by golden tests. Suspicious review bursts (many 5-star in a short window) reduce `review_spread`. First-party weight grows as our own review count grows. Every result carries a one-line "why ranked" built from the top two contributing terms.

## 5. Discover flow

See `02-discover-flow.html`.

1. Client sends `GET /v1/discover` with lat, lng, radius, category, filters.
2. Offline: the app ranks the downloaded POI pack locally, OSM signals only.
3. Online: look up Redis by geo cell (about 5 km) and category. The cached value is the candidate list for the whole cell (`place_id` plus our own score, no Google content), so it is filled by a query that covers the entire cell, not the first caller's radius. The request then filters to the caller's radius and re-ranks by distance from the caller's position, so two users in the same cell can get different results.
4. Miss: PostGIS query over the whole cell for OSM candidates, plus one Google Nearby/Text Search call for ratings, merge by `google_place_id` or name+distance match.
5. Score, rank, cache ids and scores for 6 hours, return the list.

Quota control: per-user monthly cap on live Google searches (free plan), then OSM-only results with first-party reviews.

## 6. Offline maps

See `03-offline-pack-sequence.html`.

**What works offline:** base map for downloaded regions, saved trip places, local POI search and the emergency lookup (hospital, pharmacy, petrol, ATM) from the POI pack, the expense ledger, trip plan viewing and editing. **What needs a network:** live ratings, routing (v1), AI notes, first sync of other members' changes.

**Packs**
- Base map: Protomaps PMTiles built from a country or planet OSM extract, hosted on R2. A worker cuts a region with `pmtiles extract` for a bounding box and zoom range 0 to 14 (to 16 around the trip centre).
- POI pack: a SQLite file per region with an R-tree on coordinates and FTS5 on names, categories and key tags, built from the same OSM extract.
- Each pack has a manifest: id, version (OSM extract date), bbox, zoom range, byte size, sha256.
- Pack sizes depend on region density. Expect tens of MB for a city and hundreds for a state; measure in the weeks 12 to 13 spike and set download warnings from real numbers.

**Client**
- `maplibre-react-native` renders the map. Confirm PMTiles source support on both platforms in the spike. Fallback: MapLibre's own offline region API against a tile endpoint, or MBTiles served from a small local tile function.
- Downloads are resumable range requests, run in the background, only on Wi-Fi by default, verified by sha256 before install.
- Storage manager: list packs, size, last used, expiry (default 90 days), delete, auto-update prompt when a newer data version exists.
- Offline POI search queries the local SQLite pack; the ranking function from `packages/shared` runs on device, so results match online ordering minus live ratings.

**Server**
- `POST /v1/trips/:id/packs` returns a pack id. If a pack with the same `region_key` exists (deterministic from bbox, zoom, data version), return its signed URLs at once. Otherwise enqueue a build and notify by push when ready.
- Signed URLs expire in 15 minutes; the client re-requests on resume.
- Shared region packs (for example a whole state) are built once and reused by every trip inside them.

**Later:** offline routing with Valhalla tiles per region.

## 7. Group expenses

See `04-expense-flow.html`.

**Rules**
1. Integer minor units everywhere. The trip has a base currency; each expense has its own currency and a fx rate snapshot taken at entry.
2. Split modes: `equal`, `shares` (weights), `percent`, `exact`. The result is a list of integer shares that must sum to the amount. Remainder rule, identical on every device and on the server: order the people in the split with the payer first (only if the payer is in the split), then the rest by member id ascending; give one minor unit each in that order until the remainder is zero. The remainder is always smaller than the number of people, so nobody gets more than one extra unit. `exact` mode never uses this rule: if the amounts do not add up to the total, the expense is rejected.
3. The ledger is append-only. Edit means void the old row and add a new one. Voids are logged with who and when.
4. A database constraint trigger rejects any expense whose splits do not add up (`db/schema.sql`).

**Balances:** `net(member) = paid − owed + settlements_sent − settlements_received`, in base currency.

**Fewest transfers (greedy):**
```
creditors = members with net > 0, sorted desc
debtors   = members with net < 0, sorted by |net| desc
while both non-empty:
    pay = min(creditor.net, -debtor.net)
    emit transfer(debtor -> creditor, pay)
    reduce both; drop any that reach 0
```
This produces at most n−1 transfers. It is not always the true minimum, which is NP-hard in general; it is the standard practical answer.

**Settle up:** the app builds a UPI deep link (`upi://pay?pa=<upi_id>&am=<amount>&cu=INR&tn=Trailmate`) and opens the user's payment app. The user confirms there; the app never handles money. After paying, the payer taps "mark as paid", which writes a settlement row.

## 8. Sync protocol

- Each mutation made offline gets a client-generated `op_id` (UUIDv7) and is stored in a local outbox.
- `POST /v1/sync` accepts a batch. For every op the server checks that the caller is a member of the op's trip, then applies the batch in one transaction that first takes a per-trip advisory lock (`pg_advisory_xact_lock(hashtext(trip_id))`).
- Each applied op is recorded in `sync_ops` keyed by `(user_id, op_id)`; a repeat of the same user's op_id is ignored (idempotent retry). Another user's op_id never collides with it.
- Clients pull changes with `GET /v1/sync?since=<seq>` per trip. Every write that adds ledger rows or sync ops for a trip takes the same per-trip lock, not only `POST /v1/sync`. Because commits are serialised per trip by the lock, `seq` order equals commit order and a pull cannot skip a late-committing row.
- Conflict policy: ledger rows never conflict (append-only, ids unique). Trip metadata and item order use last-write-wins by server time. Two people adding the same expense twice is a user-level duplicate, surfaced by a "looks like a duplicate" hint, not merged silently.
- Clock skew: ordering uses server `seq`, never device time.

## 9. API surface (v1)

All routes are under `/v1`, JSON, authenticated unless stated. Public exception: `GET /v1/discover` works without an account (the guide's browsing promise), with a stricter per-IP rate limit, bot protection and no live Google calls; every other route requires a session.

| Method and path | Purpose |
|---|---|
| `GET /discover` | Ranked places. Query: lat, lng, radius, category, filters, cursor |
| `GET /places/:id` | Place detail, live fields merged |
| `GET /places/:id/summary` | AI review summary (cached per place id and day) |
| `GET /emergency` | Nearest hospital, pharmacy, petrol, ATM. OSM only, cacheable |
| `POST /trips`, `GET /trips/:id`, `PATCH /trips/:id` | Trip CRUD |
| `POST /trips/:id/invites`, `POST /trips/join` | Invite link and join (token hashed at rest) |
| `POST /trips/:id/items`, `PATCH` and `DELETE /items/:id`, `POST /trips/:id/items/reorder` | Itinerary |
| `POST /trips/:id/expenses` (Idempotency-Key), `GET /trips/:id/expenses`, `POST /expenses/:id/void` | Ledger |
| `GET /trips/:id/balances`, `POST /trips/:id/settlements` | Balances and settle up |
| `POST /trips/:id/packs`, `GET /packs/:id` | Request pack, get manifest and signed URLs |
| `POST /sync`, `GET /sync` | Offline sync |
| `GET /me/export`, `DELETE /me` | Data export and erasure |

## 10. Security

Applied to every route, in request order (from the global endpoint-security rules):
1. **Edge:** Cloudflare or Vercel WAF, bot protection (Turnstile) on signup, login and invite join.
2. **Door:** rate limit per IP, user and API key in Redis, 429 with `Retry-After`; JSON body limit 100 KB; request timeout; authenticate before any work.
3. **Validation:** Zod `.strict()` on every input; caps on array sizes and JSON depth; reject `__proto__` and `constructor` keys.
4. **Authorization:** server checks trip membership on every trip-scoped read and write (IDOR); never trust client ids, prices or roles. Postgres RLS is the second wall.
5. **Usage:** parameterised queries only; allowlist outbound hosts; signed pack URLs expire in 15 minutes.
6. **Replay:** Idempotency-Key on expense and settlement writes; invite tokens single use.
7. **Errors:** RFC 7807 responses with request id, no stack traces; alerts on 401, 403 and 429 spikes.

Auth: passkeys plus Google sign-in. Web uses `__Host-` HttpOnly Secure SameSite=Lax cookies; mobile keeps tokens in Keychain or Keystore through `expo-secure-store`. Access tokens 15 minutes, refresh rotation with reuse detection. No tokens in localStorage.

Location data: collected only when a feature needs it, never stored as a history, shared in a trip only when the user opts in. Erasure removes the account within 30 days: trips the user owns are handed to the earliest other member who has an account (guests cannot own a trip; if there is none, the trip is deleted), personal fields such as UPI id are cleared, and the display name stays on ledger rows so other members' balances remain correct.

## 11. Observability and testing

- Sentry (errors), OpenTelemetry traces, PostHog (funnels), uptime check on `/healthz`, custom metrics: Google calls per day by SKU, cache hit rate, pack build time, sync lag, 429 rate.
- Alert when Google spend passes 70% of the monthly budget; hard kill switch disables live enrichment.
- Tests: unit (ranking golden cases, split engine property tests: shares always sum, balances always net to zero), API integration against a real Postgres, offline simulation (airplane mode e2e with Maestro), load test the discover path.

## 12. Configuration

`.env.example` (no real values committed):
```
DATABASE_URL=
REDIS_URL=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
GOOGLE_PLACES_API_KEY=        # server only, restricted by API and IP
AI_GATEWAY_API_KEY=
SESSION_SECRET=
SENTRY_DSN=
TURNSTILE_SECRET=
GOOGLE_MONTHLY_BUDGET_USD=
```

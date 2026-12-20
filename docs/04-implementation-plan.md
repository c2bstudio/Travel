# Step-by-step implementation plan

Timeline in `diagrams/06-implementation-plan.html`: 22 weeks for one developer working full time with an AI coding assistant. Add 30% if part time. Each phase ends with an exit gate; do not start the next phase's dependent work until the gate passes. Work on a branch per change, merge after CI and the CodeRabbit review are clean (medium and above findings fixed first).

Principles: build the riskiest, most valuable pieces early (ranking, split engine, offline packs); keep the money and ranking logic as pure functions in one shared package; cut scope before cutting tests.

---

## Phase 0: Foundation (W0 to W3)

**0.1 Repo and guardrails (W0 to W2)**
```powershell
cd P:\Travel
npm init -y   # then set "private": true, "type": "module", "workspaces": ["packages/*"]
npm install -D --save-exact typescript vitest @vitest/coverage-v8 fast-check eslint @eslint/js typescript-eslint
```
Phase 0 uses plain npm workspaces with one package. Add more workspace globs (`apps/*`, `services/*`) and a task runner such as Turborepo only when a second package exists. The pre-push hook is a plain git hook (`.githooks/pre-push`, enabled by the `prepare` script). The secret scan is `scripts/secret-scan.mjs` locally and gitleaks in CI.
- TypeScript strict everywhere, shared `tsconfig.base.json`.
- CI (GitHub Actions): install with lockfile, lint, typecheck, test, `npm audit`, secret scan (full history).
- Pre-push hook runs the same gate locally. Branch protection on `main`; PRs only.
- `.env.example`, `.gitignore` (no `.env`), pinned dependency versions, lockfile committed.
- ADR 001 to 004 written (no scraping; OSM + Google hybrid; pack format; append-only ledger).

**0.2 Shared engines (W0 to W3)** in `packages/shared`:
- `money.ts`: amounts are safe-integer minor units (JS `number`, checked with `Number.isSafeInteger`); parse and format; no floats. Wire format is a plain JSON integer. Postgres `bigint` columns come back from drivers as strings, so convert with `Number()` plus the safe-integer check at the database boundary only.
- `split.ts`: `equal`, `shares`, `percent`, `exact`; remainder rule; returns shares that sum exactly.
- `balances.ts`: greedy creditor/debtor matching.
- `ranking.ts`: Bayesian average and category weights from config; "why ranked" string.
- Tests: golden cases for ranking; property tests with fast-check (shares always sum to the amount; balances always net to zero; simplified transfers settle every balance; at most n-1 transfers).

**Exit gate:** CI green on an empty app; 95% coverage on `packages/shared`; 10,000 random split cases pass; Tier 2 W0 items closed.

---

## Phase 1: Discover (W3 to W8)

**1.1 Database (W3)**
- Create Postgres with PostGIS in the Mumbai region (staging first). Apply `db/schema.sql` as the baseline migration; set up the migration tool (expand/contract rule from now on).

**1.2 OSM ingest (W3 to W5)**
- Download a regional extract (for example the India or a state `.pbf` from Geofabrik). Import with `osm2pgsql` or Overpass queries into a staging table, then map tags into `places`:

| Category | OSM tags |
|---|---|
| petrol | `amenity=fuel` |
| ev_charging | `amenity=charging_station` |
| hospital | `amenity=hospital` (plus `healthcare=hospital`) |
| pharmacy | `amenity=pharmacy` |
| atm | `amenity=atm` |
| restaurant | `amenity=restaurant`, `amenity=cafe` |
| stay, cottage | `tourism=hotel`, `guest_house`, `hostel`, `chalet`, `apartment` |
| attraction, viewpoint | `tourism=attraction`, `viewpoint`, `historic=*`, `natural=waterfall` and similar |

- Weekly refresh job; add OSM attribution to the app and web footer.

**1.3 Discover API (W5 to W7)**
- `GET /v1/discover` with Zod `.strict()` schema, per-IP rate limit, geo query using `ST_DWithin` then `ORDER BY geom <-> point`, keyset pagination.
- Redis cache for ranked place ids and own scores, 6-hour TTL.

**1.4 Google adapter (W6 to W8)**
- One Nearby or Text Search request per category and area, field mask for name, id, rating, review count, open now; 3-second timeout; circuit breaker; match to OSM by `google_place_id` or name plus distance.
- Spend meter (Redis counter per SKU per day), 70% alert, 90% switch to light mode, 100% kill switch.

**1.5 Web UI (W6 to W8)**
- Next.js: map plus list, category chips, filters (rating, review count, open now, distance, price, veg, parking, EV, 24x7), "why ranked" line, loading, empty and error states.
- Lucide icons only; modest button radius; keyboard and screen-reader pass.

**Exit gate:** discover p95 under 300 ms cached and under 1.5 s uncached on staging; cost per search logged; with Google disabled the app still returns useful ranked results; 20 hand-checked searches in two real regions look right.

---

## Phase 2: Accounts and trips (W7 to W10)

**2.1 Auth (W7 to W8):** passkeys and Google sign-in; sessions as in tech design; email verification; logout everywhere; Turnstile on signup and join.

**2.2 Trips (W8 to W10):** CRUD, invite links (random token, stored hashed, 30-minute to 7-day expiry choices, single use), guest members without accounts, itinerary items with day and order, route time between stops (hosted routing API in v1).

**2.3 Authorization tests:** for every trip-scoped route, a test that a non-member gets 404, and RLS tests that bypass the API and still see nothing.

**Exit gate:** a group of five can create a trip, join by link and build a shared itinerary; IDOR test suite passes; no route without an auth check.

---

## Phase 3: Group expenses (W9 to W12)

**3.1 API (W9 to W10):** `POST /trips/:id/expenses` with Idempotency-Key, server recomputes the split with the shared engine (never trusts client shares), writes expense and splits in one transaction (the DB trigger is the last check), `void`, `balances`, `settlements`.

**3.2 UI (W10 to W12):** add-expense sheet with the four split modes, per-person balances, "who pays whom", UPI deep link per transfer, mark as paid, void with reason, multi-currency with fx snapshot (rate source: a free rates API, cached daily; the user can override).

**3.3 Tests:** e2e of a five-person trip with 30 expenses; property test that balances net to zero after any sequence of adds, voids and settlements; rounding golden cases.

**Exit gate (milestone: Web MVP, W12):** invite five real friends to a test trip, run it end to end, zero ledger mismatches.

---

## Phase 4: Mobile and offline (W10 to W17)

**4.1 App shell (W10 to W13):** Expo (Expo Router), secure-store for tokens, MapLibre map, discover and trip screens sharing `packages/shared`, EAS builds for internal testing.

**4.2 Offline spike (W12 to W13), one week, decides the pack format:**
- Load a PMTiles file from device storage in MapLibre on a low-end and a mid-range Android device (iOS deferred); measure render speed and memory.
- Measure real pack sizes for a city, a district and a state at zoom 0 to 14.
- Decide: PMTiles directly, or the MapLibre offline region API, or MBTiles behind a local tile function.

**4.3 Pack builder (W13 to W15):** worker job: `pmtiles extract` for a bounding box, build the POI SQLite (R-tree plus FTS5), upload to R2, write the manifest and sha256; `POST /trips/:id/packs`; shared region packs reused by `region_key`.

**4.4 Download manager and offline search (W14 to W16):** resumable background downloads on Wi-Fi, checksum verify, install, storage screen with delete and update, local POI search and the Emergency screen using the same ranking function.

**4.5 Sync (W14 to W17):** local SQLite outbox, `POST /sync` batches, `GET /sync?since=seq`, idempotent retries, airplane-mode e2e (Maestro): add expenses offline on two phones, reconnect, balances match.

**4.6 Google data and AI notes (W13 to W15):** place detail with live fields; AI summaries grounded only on stored place ids and fetched review snippets, cached per place and day, hidden if the gateway fails.

**Exit gate:** on a real phone in airplane mode: map renders, local search and Emergency work, a trip and ledger can be edited; reconnect merges with no duplicate or lost expense; pack download resumes after a killed connection.

---

## Phase 5: Harden and launch (W16 to W22)

**5.1 Security and load (W16 to W18):** DAST baseline against staging, dependency and secret scans, review every route against the endpoint rules, k6 load test on discover and sync at 5x expected peak, restore drill, rollback drill.

**5.2 Privacy and breach readiness (W16 to W18):** privacy policy, terms, DPDP consent wording, erasure and export tested end to end, retention job, breach plan and tabletop exercise.

**5.3 Closed beta (W17 to W20):** 20 real trips across two regions; track search to save conversion, offline pack completion rate, ledger disputes, crash-free sessions (target 99.5%), Google spend per active user against the model.

**5.4 Release (W19 to W22):** store listings, privacy labels and data-safety forms, location permission wording, EAS submit, staged rollout (10%, 50%, 100%), status page and support inbox live.

**Exit gate (launch):** Tier 2 checklist signed (`06-tier2-checklist.md`), pen-test findings closed or accepted by Prathap, restore and rollback drills dated, Google budget alerts live.

---

## After launch (not in the 22 weeks)

Offline routing (Valhalla regional tiles), receipt scanning, shared photo album, trip PDF, first-party reviews UI at scale, Hindi and other languages, booking affiliate links, admin panel with MFA.

## Risks to watch

| Risk | Early signal | Response |
|---|---|---|
| PMTiles on device is slow or unsupported | W12 spike numbers | Use MapLibre offline regions or MBTiles; plan has one week of slack for this |
| Google cost above model | spend meter, cost per MAU | Light mode, tighter free cap, OSM-first, alternative data sources |
| OSM data thin in target villages | W5 hand checks | Seed with first-party entries; community "add a place" earlier |
| Sync bugs corrupt the ledger | property tests fail | Ledger is append-only; fix forward, never rewrite rows |
| Scope creep | tasks slipping past a gate | Cut from the "after launch" list, never from tests or security |

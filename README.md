# Trailmate

Working name. A mobile and web app that ranks the best places on a trip (attractions, food, stays, cottages, petrol, EV charging, hospitals, pharmacies, ATMs), plans the days, works offline, and splits group expenses.

Status: local web demo and a first Android app. Nothing is hosted yet.

MVP scope: web + Android only (iOS deferred). Free-tier MVP costs about $37 in year one; see section 0 of [docs/05-hosting-and-costs.md](docs/05-hosting-and-costs.md).

## Read in this order

| File | What it is |
|---|---|
| [docs/01-user-guide.md](docs/01-user-guide.md) | User documentation |
| [docs/02-technical-design.md](docs/02-technical-design.md) | Architecture, data sourcing, ranking, offline maps, ledger, sync, API, security |
| [db/schema.sql](db/schema.sql) | PostgreSQL + PostGIS schema, constraints, RLS |
| [docs/04-implementation-plan.md](docs/04-implementation-plan.md) | Step-by-step 22-week plan with exit gates |
| [docs/05-hosting-and-costs.md](docs/05-hosting-and-costs.md) | Hosting choices, monthly cost by scale, Google API cost levers |
| [docs/06-tier2-checklist.md](docs/06-tier2-checklist.md) | Pre-build system design checklist (Tier 2) |
| [docs/13-runbook.md](docs/13-runbook.md) | Backup, restore, rollback, alerts, breach plan |
| [docs/14-phase-status.md](docs/14-phase-status.md) | What each phase has now and what is waiting |
| [docs/15-test-list.md](docs/15-test-list.md) | What to test by hand on the web and an Android phone |

## Diagrams (open in a browser)

| File | Shows |
|---|---|
| [diagrams/01-architecture.html](docs/diagrams/01-architecture.html) | System architecture |
| [diagrams/02-discover-flow.html](docs/diagrams/02-discover-flow.html) | How a Discover search is answered |
| [diagrams/03-offline-pack-sequence.html](docs/diagrams/03-offline-pack-sequence.html) | Offline map pack request, build and download |
| [diagrams/04-expense-flow.html](docs/diagrams/04-expense-flow.html) | Expense to settlement |
| [diagrams/05-data-model.html](docs/diagrams/05-data-model.html) | Core data model |
| [diagrams/06-implementation-plan.html](docs/diagrams/06-implementation-plan.html) | Build plan timeline |

## Key decisions

1. No scraping of Google Maps. OpenStreetMap supplies the base places; Google Places is used live, one request per category and area, for ratings.
2. Money is integer minor units, the ledger is append-only, and a database trigger rejects splits that do not add up.
3. Offline is a first-class feature: regional PMTiles map packs plus a local SQLite POI pack, with an outbox for sync.
4. Stack: Expo, Next.js, Hono, Postgres + PostGIS, Redis, Cloudflare R2, MapLibre, in a pnpm and Turborepo monorepo.

## Run the local web demo

Needs Node 24 and Docker.

```powershell
npm ci
```
```powershell
npm run db:up
```
```powershell
npm run import:osm
```
```powershell
npm run dev
```

Then open http://localhost:8787. New accounts are confirmed, and passwords reset, with links that `npm run dev` prints in its console. The demo covers Discover (OpenStreetMap places for Goa), sign-in, trips with invite codes, and expense splitting. Sign-in scenarios and security levels are in [docs/08-sign-in-scenarios.md](docs/08-sign-in-scenarios.md), and Discover scenarios in [docs/09-discover-scenarios.md](docs/09-discover-scenarios.md). Account and trip scenarios are in [docs/10-accounts-and-trips-scenarios.md](docs/10-accounts-and-trips-scenarios.md). Expense scenarios are in [docs/11-expenses-scenarios.md](docs/11-expenses-scenarios.md). The current screens are described in [docs/12-experience-scenarios.md](docs/12-experience-scenarios.md). The stylesheet is built automatically by `npm run dev`; database changes in `db/migrations` are applied by `npm run db:up`.

## Run the Android app on a phone

Needs Android SDK Platform Tools ([download](https://developer.android.com/tools/releases/platform-tools)) with `adb` on your PATH. Turn on USB debugging, connect the phone, accept the "Allow USB debugging" prompt on it, keep `npm run dev` running, then:

```powershell
adb reverse tcp:8787 tcp:8787
```
```powershell
adb reverse tcp:8081 tcp:8081
```
```powershell
npm run android -w @trailmate/mobile
```

The command installs Expo Go (Expo's test app) if the phone does not have it. The Map tab does not work inside Expo Go; it needs the real app.

### The real app, with offline maps

Needs the Android SDK, Java 17 or 21 and `ANDROID_HOME` set. It builds a debug app with the code packed inside, installs it and leaves the dev server out.

```powershell
cd apps/mobile
```
```powershell
npx expo prebuild -p android
```
```powershell
New-Item -ItemType Directory -Force android/app/src/main/assets
```
```powershell
npx expo export:embed --platform android --dev false --entry-file index.ts --bundle-output android/app/src/main/assets/index.android.bundle --assets-dest android/app/src/main/res
```
```powershell
cd android
```
```powershell
./gradlew.bat assembleDebug
```
```powershell
adb install -r app/build/outputs/apk/debug/app-debug.apk
```
```powershell
adb reverse tcp:8787 tcp:8787
```

Keep `npm run dev` running for sign-in and syncing. If the build stops with a download timeout, set `$env:GRADLE_OPTS = "-Djava.net.preferIPv4Stack=true"` and run it again. The first build takes 15 minutes or more.

Not built yet: Google ratings and sign-in, email delivery and hosting.

Tests that need Docker: `npm run test:api` and `npm run test:db`.

# Trailmate

Working name. A mobile and web app that ranks the best places on a trip (attractions, food, stays, cottages, petrol, EV charging, hospitals, pharmacies, ATMs), plans the days, works offline, and splits group expenses.

Status: design complete, no application code yet.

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

Then open http://localhost:8787. New accounts are confirmed with a link that `npm run dev` prints in its console. The demo covers Discover (OpenStreetMap places for Goa), trips with invite codes, and expense splitting.

Not in the demo: the Android app, offline maps, Google ratings, passkeys or Google sign-in, email verification, other currencies, and hosting.

Tests that need Docker: `npm run test:api` and `npm run test:db`.

# Hosting and cost model

**Chosen for launch (2026-12-27): one AWS Lightsail server**, about $9 to $10 a month with the domain. Files and steps: [deploy/README.md](../deploy/README.md). The sections below are the earlier options, written when there was also a web app.

All figures are **estimates in USD per month**, built on the assumptions below. Google prices come from Google's public pricing page (checked while writing; the page revises SKUs, so recheck before launch). Other vendors' prices are list prices as I know them and need a recheck on the day you sign up. Convert to INR at the current rate.

## 0. MVP on free tiers (web + Android only, iOS deferred)

**Year one: about $37.** Google Play account $25 once, domain about $12 a year. Infrastructure $0 a month while usage stays inside the free tiers.

| Piece | Free option |
|---|---|
| Web + API | Cloudflare Pages and Workers (commercial use allowed; Vercel Hobby is not). Hono runs on Workers; Workers cannot run long Node jobs or native tools |
| Pack builder and OSM ingest | GitHub Actions scheduled or manual workflows (free minutes for private repos) or your own PC, uploading the result to R2. These need `osm2pgsql` and `pmtiles`, so they cannot run on Workers |
| Database | Neon or Supabase free, PostGIS included, about 0.5 GB |
| Redis | Upstash free |
| Packs and tiles | Cloudflare R2, 10 GB free, no egress fee |
| Map rendering | MapLibre + self-hosted Protomaps tiles |
| Routing | OpenRouteService free tier |
| Auth | Better Auth (self-hosted) or Supabase Auth free |
| Google Places | About 1,000 free searches a month; beyond that run OSM-only |
| AI summaries | Left out of the MVP |
| Monitoring, email, push, CI | Sentry, PostHog, UptimeRobot, Resend, Expo push, GitHub Actions, CodeRabbit CLI, all free tiers |
| Android builds | Expo EAS free tier |

The $0 infrastructure claim holds only while pack builds fit inside free CI minutes and disk. If a large region does not, a small VM at about $5 to $10 a month runs the builder. Capacity estimate (not measured): about 250 active users with Google on, roughly 1,000 to 2,000 OSM-only.

**First upgrades:** (1) database to a paid plan, about $25 a month, before any public launch (free tiers pause when idle and have little or no backup history); (2) Google Places beyond the free searches, about $0.035 per search; (3) hosting and Redis only if request limits are hit. Running a closed beta without backups is an accepted risk, owner Prathap.

**iOS later:** Apple Developer Program $99 a year, plus one iOS device for the map-pack spike. Nothing in the design blocks it: the app is Expo, so iOS is a build and store-listing task.

Everything below is the paid, scaled model.

## 1. Recommended hosting

| Layer | Choice | Region | Why |
|---|---|---|---|
| Web + API | Vercel (Fluid Compute, Node) | Mumbai (`bom1`) | Zero-ops deploys, preview URLs, WAF and BotID. Pro plan is required for commercial use |
| Database | Supabase Pro (Postgres + PostGIS, RLS) or Neon | Mumbai (`ap-south-1`) | PostGIS included, daily backups, easy path to read replicas |
| Redis | Upstash | Mumbai | Pay per request, serverless-friendly |
| Files, tiles, packs | Cloudflare R2 + a Worker for range reads | Global | No egress fee, which matters because offline packs are large downloads |
| Jobs | Vercel Queues or BullMQ on a small VM | Mumbai | Pack builder and OSM ingest need more CPU and disk than a request function; run them on a VM if they exceed function limits |
| Mobile builds | Expo EAS | n/a | Builds, store submission, OTA updates |
| Monitoring | Sentry, PostHog, uptime check | n/a | Free tiers cover launch |

Environments: `dev` (local Docker Postgres + PostGIS), `staging` (separate Supabase project, Vercel preview), `prod`. Secrets live in Vercel and Supabase env stores, never in the repo. Backups: daily automatic, plus point-in-time recovery once real users exist; restore drill before launch.

**Cheaper alternative at scale:** one Hetzner or similar VM running Postgres, Redis, and the workers (about $40 to $120 a month at growth scale). It can cut the database, cache and worker lines by half or more (not the whole infra total) but you own patching, backups and failover. Not worth it before roughly 10k MAU.

## 2. Usage assumptions (per monthly active user)

- 4 live Discover searches (one Google request each) and 2 place-detail opens.
- 1 AI review summary.
- Free tier: capped live searches. "Google-light" mode below assumes 2 live searches and 1 detail open, with OSM and first-party data covering the rest.

Google prices used: Nearby/Text Search Enterprise (returns ratings) $35 per 1,000 up to 100k, $28 next tier; first 1,000 per month free per SKU. Place Details Enterprise assumed $20 per 1,000 (the page snapshots I saw disagreed on this SKU; verify).

## 3. Monthly cost by scale

| Line | Launch ≤1k MAU | Growth 10k MAU | Scale 100k MAU |
|---|---|---|---|
| Vercel (Pro + usage) | 20 | 80 | 400 |
| Database | 25 | 90 | 500 |
| Redis | 2 | 15 | 120 |
| R2 + Workers (packs, tiles) | 6 | 20 | 80 |
| Sentry | 0 | 26 | 80 |
| PostHog | 0 | 25 | 250 |
| Expo EAS | 19 | 19 | 199 |
| AI summaries | 3 | 60 | 600 |
| Routing (hosted free tier, then small VM) | 0 | 20 | 200 |
| Email / SMS / push | 0 | 20 | 200 |
| Apple developer (amortised) + domain | 9 | 9 | 9 |
| Support and misc tools | 0 | 0 | 100 |
| **Infrastructure subtotal** | **~85** | **~385** | **~2,740** |
| **Google Places, full live mode** | 125 | 1,745 | 15,845 |
| **Total, full live mode** | **~210** | **~2,130** | **~18,600** |
| Google Places, Google-light mode | 35 | 845 | 8,245 |
| **Total, Google-light mode** | **~120** | **~1,230** | **~11,000** |
| Cost per MAU, full / light | 0.21 / 0.12 | 0.21 / 0.12 | 0.19 / 0.11 |

**Read this:** Google Places is 60% of the cost at launch, about 80% at growth and 85% at scale. Everything else is small. The business model has to cover about $0.11 to $0.21 per active user per month, or you must cut Google usage.

## 4. Levers that cut the Google bill

1. **One request per category and area**, never Place Details per result (about 20x cheaper).
2. **Field masks**: request only the fields shown. Ratings force the Enterprise SKU, so ask for them only when ranking needs them.
3. **OSM first** for petrol, hospitals, pharmacies, ATMs and EV charging. These categories need no Google call at all.
4. **Free plan cap** on live searches; paid plan raises it. Past the cap the app serves OSM plus first-party reviews.
5. **First-party reviews** grow over time and reduce reliance on Google ratings.
6. **Cache ranked `place_id` lists and own scores** for hours. Allowed under the stored-data rule; Google content itself is not cached.
7. **Budget guard**: alert at 70% of `GOOGLE_MONTHLY_BUDGET_USD`, automatic switch to Google-light at 90%, kill switch at 100%.
8. **Alternative data**: evaluate Foursquare Places and the Tripadvisor Content API for categories where their terms and price fit better.

## 5. One-time and yearly costs

| Item | Cost |
|---|---|
| Apple Developer Program | $99 per year, deferred (Android first) |
| Google Play developer account | $25 once |
| Domain | about $12 per year |
| Privacy policy, terms, DPDP consent wording (lawyer review) | $200 to $1,000, depends on counsel |
| App icon, store screenshots, brand | design time or $0 if done in-house |
| Pen test before scale | $1,500 to $5,000 for a focused mobile + API test |

## 6. Revenue needed to cover costs

| Scale | Monthly cost (light mode) | Required revenue per MAU |
|---|---|---|
| 1k MAU | ~120 | 0.12 |
| 10k MAU | ~1,230 | 0.12 |
| 100k MAU | ~11,000 | 0.11 |

Likely sources: stay and activity affiliate links (commission rates differ by programme and are usually single-digit percent; confirm each), a paid plan that lifts the live-search cap and unlocks offline packs over a size, and later B2B listings. At a $0.12 requirement, a paid plan at $2 a month with 6% conversion covers it on its own; affiliate income is upside. These are planning numbers, not forecasts.

## 7. Sensitivity

| If this changes | Effect |
|---|---|
| Searches per MAU double (4 to 8) | Full-mode Google cost roughly doubles |
| Cache and OSM-first cut live searches by half | Google cost roughly halves (that is the light column) |
| Google raises SKU prices 20% | Totals rise about 12% to 17% |
| Pack downloads 100 MB × 3 per MAU, 10k MAU | R2 egress $0; storage under $5; request cost under $5 |
| Same downloads served from a CDN that bills egress at $0.05/GB | About $150 a month at 10k MAU, which is why R2 is chosen |

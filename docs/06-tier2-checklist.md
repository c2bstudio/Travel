# Tier 2 system design checklist (pre-build)

Tier 2 applies: the app has logins, user data, location and money records. Source: the 20-section master checklist. Statuses are honest for today (design stage, no code):

- **Done**: decided and written down in this design.
- **Gate Wn**: cannot be done until code exists. It is assigned to a plan week and blocks that phase's exit. Owner is Prathap unless stated.
- **N/A**: with the reason.
- **Accepted risk**: named owner.

| # | Section | Status | Where / when |
|---|---|---|---|
| 0 | Ownership and guardrails | Done: technical owner, reviewer and launch approver is Prathap (solo, CodeRabbit as second reviewer). Out-of-scope list in tech design section 1. Gate W0: ADRs started (first ADRs: no scraping, OSM + Google hybrid, offline pack format, append-only ledger), support hours, launch date | `02-technical-design.md` |
| 1 | Requirements | Done: roles (owner, member, guest), journeys, edge cases, acceptance criteria in user guide and plan exit gates. Gate W0: success metrics and analytics event list; localization (English first, Hindi and RTL deferred, accepted risk, owner Prathap). Constraints: Done for laws (DPDP Act; location is personal data) and data residency (Mumbai regions) | `01-user-guide.md`, `04-implementation-plan.md` |
| 2 | Architecture | Done: monolith API plus workers, component diagram, data flow, sync vs async paths, third parties with cost, regions, environments. Gate W0: failure mode and graceful degradation per third party (starting points: Google down gives OSM-only results; AI gateway down hides summaries; R2 down blocks new pack downloads only); vendor exit plan | `diagrams/01`, `02-technical-design.md`, `05-hosting-and-costs.md` |
| 3 | Data | Done: schema, keys, constraints, indexes, enums, soft delete, retention intent. Gate W3: migration tool with expand/contract, rollback plan, test data synthetic only. Gate W10: backups encrypted, PITR, RPO 24 h and RTO 4 h agreed, restore tested with date recorded | `db/schema.sql`, `diagrams/05` |
| 4 | API design | Done: REST, `/v1` versioning, route list, Idempotency-Key on writes, RFC 7807 errors. Gate W5: OpenAPI published from Zod, pagination, rate-limit headers, request ids. N/A: webhooks (none in v1) | tech design section 9 |
| 5 | Auth and authorization | Done: passkeys plus Google sign-in with PKCE, token and cookie policy, refresh rotation with reuse detection, server-side membership checks, RLS as second wall. Gate W8: email verification, logout everywhere, IDOR tests for every trip route, brute-force protection tested. N/A: admin MFA until an admin panel exists (it will be required then) | tech design section 10 |
| 6 | Security | Done: layered endpoint plan, secrets rule, headers and CORS policy. Gate W5 to W16: SAST on every PR, dependency scanning in CI, secret scan including history, CSP report-only first, DAST on staging (W16), pen test (accepted risk until before 10k MAU, owner Prathap). N/A: file upload scanning (users upload no files in v1; avatars and photos are deferred) | tech design section 10 |
| 7 | Encryption | Done: TLS 1.3, HSTS, AES-256 at rest on the managed DB and R2, tested libraries only, no custom crypto, Ed25519 or ES256 for any JWT. Gate W8: crypto inventory (include tracking hybrid post-quantum key exchange, `X25519MLKEM768`, and confirming the host terminates TLS with it), key rotation and break-glass note | tech design section 10 |
| 8 | Rate limiting and abuse | Done: per IP, user and key in Redis, 429 with Retry-After, body limit 100 KB, Turnstile on signup, login and join. Gate W8: email and SMS bombing limits, lockout design that cannot lock out real users, quota and overage behaviour (Google cap) | tech design section 10, costs section 4 |
| 9 | Performance and scaling | Done: p95 targets (cached under 300 ms, uncached under 1.5 s), geo indexes, pagination, queue for pack builds. Gate W8 and W16: Core Web Vitals budget, query plans on discover and sync, N+1 check, k6 load test, 10x estimate (Google cost is the first thing that breaks, see costs doc) | plan phases 1 and 5 |
| 10 | Reliability | Done: timeouts and fallbacks design, idempotent retries and queue consumers. Gate W10: backoff with jitter, circuit breaker on Google, health checks, SLOs (99.5% API), DR plan, status page. Accepted risk: single region at launch, owner Prathap | tech design sections 5, 8 |
| 11 | Observability | Done: Sentry, traces, PostHog, custom metrics list, budget alerts. Gate W5: structured logs with request id, no PII in logs, alerts with runbooks | tech design section 11 |
| 12 | Frontend and UX | Done: no pill buttons, no emoji icons (Lucide icon set), WCAG 2.2 AA target, loading, empty and error states designed. Gate W8 and W13: tokens, device matrix, screen-reader pass on priority journeys, reduced motion, SEO metadata, 404 and 500 pages, cookie consent gating analytics | user guide |
| 13 | Testing | Done: unit, property, integration, e2e, load, security test plan. Gate W3: coverage threshold 95% on `packages/shared`; no skipped critical tests | tech design section 11 |
| 14 | Deployment and DevOps | Done: dev, staging, prod; CI and CodeRabbit gate; migrations as a separate step. Gate W0: branch protection and required reviews, secrets via env store. Gate W16: rollback tested, feature flags for risky changes, smoke tests | `05-hosting-and-costs.md` |
| 15 | Privacy and compliance | Done: location minimised, no history, erasure and export endpoints specified. Gate W16: privacy policy, terms, consent wording (DPDP), DPA with vendors, retention job, data deletion tested, records of processing, privacy contact. N/A: PCI (no card data; UPI is opened in the user's payment app). Children: 13+ stated in terms (accepted risk, owner Prathap) | tech design section 10 |
| 16 | Data breach readiness | Gate W16: written plan, incident lead and backup, detection alerts, notification decision tree including the DPDP Board, templates, contacts, tabletop exercise held and dated | plan phase 5 |
| 17 | Cost | Done: hosting, database, API, storage and egress modelled at 1k, 10k and 100k MAU; cost per user; levers; kill switch design. Gate W5: budget alerts and hard caps configured in each vendor console | `05-hosting-and-costs.md` |
| 18 | Launch-day readiness | Gate W19: monitoring live before traffic, restore and rollback rehearsed, runbooks, status page, DNS and TLS, SPF/DKIM/DMARC, legal pages, flags, load test, pen-test findings closed or accepted, contact list | plan phase 5 |
| 19 | Pre-push gate | Gate W0: wired as a pre-push hook plus CI: secret scan, lint, types, tests, audit, migration dry run, route auth check, `.env.example`, accessibility check on changed screens | plan step 0.1 |
| 20 | Final sign-off | Gate W21: every item above marked Done, N/A with reason or Accepted risk with owner; client (self) reviews open risks | this file |

Commonly skipped items to put on the calendar now: tested restore (W10), tested rollback (W16), breach tabletop (W16), formal acceptance of any unresolved risk (W21).

## Open decisions before week 0

1. Product name and domain (Trailmate is a placeholder; check trademarks).
2. Launch region for the first OSM and pack builds (suggested: Kerala, Goa, Himachal, Karnataka coast).
3. Free-plan live-search cap (suggested 10 a month).
4. Whether Google Places is used at all in the first beta (the app works OSM-only; adding Google is a switch, not a rewrite).

# Runbook: backups, rollback, incidents and data breaches

Written before anything is hosted. Fill the names and contacts marked "to name" before launch.

## Backup and restore

Target: lose at most 24 hours of data, be back within 4 hours. The host's daily backup and point-in-time recovery are switched on when the database is created.

Rehearsal on this computer (backs up the development database, restores it into a new one, compares row counts):

```powershell
npm run drill:restore
```

A dump holds no roles. Create `trailmate_app` in the new database before restoring, or the grants fail. The drill script shows the order.

| Date | Where | Result |
|---|---|---|
| 2026-12-23 | Development database, 0.5 MB | Passed: every table's row count matched. 153 s, mostly starting the empty database |

A rehearsal against the hosted database is still to do.

## Rollback

1. Redeploy the previous release. Every migration so far only adds columns and tables, so older code runs against the newer database.
2. Never edit ledger rows to repair a mistake. Add a correcting entry.
3. A migration that removes or renames something is split in two releases: add and copy first, remove only after the new code has run for a week.
4. If data is damaged, restore to a new database, check it, then point the app at it. A backup brings back sessions, passkeys, passwords and invites revoked since it was made: run `deploy/after-restore.sh` on the copy first (see `deploy/README.md`).
5. A release older than passkeys resets passwords without removing them. Before switching passkey sign-in back on after such a rollback, delete every passkey (`DELETE FROM passkeys;`): people add them again.
6. Server, its web pages and the phone app change together: a release can add a field the other side refuses (consent at sign-up, the currency of a bill). After rolling the server back, expect newer phone builds to have sign-up and bills refused until the server is current again.
7. Phone app: do not put an older build over a newer one while bills are waiting to be sent. The newer build keeps them encrypted, where an older one cannot see them. Connect, open Trips until nothing is waiting, then install. Android refuses an older version unless it is forced.
8. Migrations are applied all in one transaction (`psql --single-transaction` over the files in order, as `scripts/db.mjs` does). One at a time, an older file briefly restores a looser view that a newer one tightens.

Not rehearsed: there is no hosted release yet.

## Health and alerts

- `GET /healthz` answers 200 when the app reaches its database, 503 when it does not. Point the uptime monitor here.
- Every error response and log line carries a request id. Ask a person reporting a problem for it.
- Alerts to set up with the host: health check failing for 5 minutes; 5xx above 1% of requests; a sudden rise in 400, 401, 403 or 429; database storage above 80%.

## Load

```powershell
npm run load:test
```

500 searches, 25 at once, without the network. 2026-12-23 on the development computer: median 74 ms, 95th percentile 100 ms, no failures. An earlier run the same hour, while the computer was busy, was slower (95th percentile 674 ms). This measures the server code and database only. Testing the hosted app over HTTP needs a separate tool (the plan names k6) and is still to do.

## Security incident or data breach

| Role | Who |
|---|---|
| Incident lead | Prathap |
| Backup | to name |
| Privacy contact shown to users | to name |

1. **Contain (first hour).** Revoke what leaked: delete all sessions (`DELETE FROM sessions`), rotate the database password and host tokens, block the address or account involved, take the affected feature offline if needed.
2. **Keep evidence.** Export logs before they expire. Write down the time of each action.
3. **Assess.** Which people, which data, from when to when, and whether it is still going on.
4. **Notify.** Under India's DPDP Act the Data Protection Board and each affected person are told without delay; the Board expects a fuller report within 72 hours. CERT-In expects incident reports within 6 hours. Have a lawyer confirm the current rules and forms before launch.
5. **Fix and learn.** Close the hole, add a test, add a row to the engineering checklist.

Message to affected people:

> On [date] we found that [what happened]. The information involved was [list]. We have [what was done]. Please [what they should do]. Questions: [privacy contact].

Tabletop exercise (walk through "a database backup was found on a public link"): **not yet held**.

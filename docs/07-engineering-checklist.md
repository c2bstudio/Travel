# Engineering checklist (read before writing code)

Each row is a mistake a CodeRabbit review found in Phase 0, or a standing security check. "Check" says what catches it automatically. Add a row after every review that finds something real.

## Database

| Rule | Why | Check |
|---|---|---|
| Every foreign key has an index whose leading columns match the key | Cascades and joins scan the whole table without one | `db/tests/indexes.test.sql` |
| Every primary table has a primary key; tenant tables have RLS enabled | A forgotten table leaks across trips | `db/tests/indexes.test.sql` |
| A row that points at a trip member also stores `trip_id`, with a composite FK `(trip_id, member_id)` | A single-column FK lets an expense in trip A name a member of trip B | `db/tests/ledger.test.sql` cases 3 and 5 |
| Keys into a table that is deleted by cascade are `DEFERRABLE INITIALLY DEFERRED` | Deleting a trip failed because members were checked before the ledger cascaded | `db/tests/ledger.test.sql` case 10 |
| Invariants live in the database too (deferred constraint trigger: splits sum to the total, and an expense must have splits) | A trigger on the child table never fires for a parent with no children | cases 2 and 4 |
| Append-only means a trigger, not a promise: only void fields may change, splits never change | RLS cannot restrict columns | cases 6 and 7 |
| Every `SECURITY DEFINER` function sets `search_path = public, pg_temp` and schema-qualifies tables | A caller can shadow a table with their own schema | `db/tests/indexes.test.sql` |
| RLS has `WITH CHECK` (insert policies) for every table that is written, including the first owner row | `USING` alone blocks the first insert | `db/tests/rls.test.sql` |
| The schema runs on plain Postgres as well as Supabase (`auth.uid()` shim) | Local dev and CI use plain Postgres | `npm run test:db` |
| `ON DELETE` rules match the privacy promise (erasure must be able to run) | "Delete my account" failed on foreign keys | case 11 |
| plpgsql resolves `NEW.column` when a statement is parsed; use `IF` branches, not a `CASE`, when one trigger serves two tables | Found by running the trigger | `db/tests/ledger.test.sql` |

## SQL injection

- Parameterised queries only: `db.query("... WHERE id = $1", [id])`.
- Never build SQL from template strings or string concatenation. ESLint rule `no-restricted-syntax` fails the build on `query`, `execute`, `unsafe` or `raw` calls given a template with `${}` or a `+` expression.
- Identifiers that must vary (column or table names) come from a fixed allowlist in code, never from input.
- The API database role is not the table owner and has no `BYPASSRLS`.
- Free-text search uses parameters with `ILIKE $1` and escaped wildcards.

## Security and breaches

| Rule | Check |
|---|---|
| No secrets in code, logs or git history; `.env` ignored, `.env.example` updated | `npm run scan:secrets` (files and history) and gitleaks in CI |
| Dependencies pinned, lockfile committed, `npm audit` clean at high | `npm run audit:deps`, CI |
| Every route authenticates first, validates with Zod `.strict()`, checks trip membership, then works | review checklist, IDOR tests per route |
| Rate limit per IP, user and key; body limit 100 KB; timeouts on every outbound call | API tests |
| Generic errors (RFC 7807), request id, no stack traces or PII in logs | API tests |
| Signed URLs short-lived; invite tokens random, hashed at rest, single use | unit tests |
| Idempotency keys scoped per user; membership checked per op in a batch | sync tests |
| Alerts on 401, 403 and 429 spikes, bulk reads, failed logins | observability gate |

| The secret scan covers new, not yet tracked files | `scripts/secret-scan.mjs` |

Never pipe a gate into `tail` before `&&`: the pipe hides the failure.

| Save a session token only from sign-in responses, never from any response that happens to have a `token` field | review |

| Static pages send `cache-control: no-cache` (or hashed file names), so a release is not mixed with old files | browser check |

| Create a session only if the checked password is still current (lock the credential row), so a reset cannot be overtaken | API test |

| A rule that overrides a map library class keeps `position: relative` on its container; check a phone-sized screen | browser check |
| Never mark a place open or closed from text the parser does not fully understand | `hours.test.ts` |

## Design and docs

- Specs are deterministic: say what happens when an input is missing (payer not in the split), when it is large, and in what order. Test with a property test.
- A cache key includes everything the result depends on, or the cached value excludes it (distance is recomputed per request).
- Separate validation errors from automatic correction: invalid `exact` splits are rejected, never "rounded".
- Sync: dedupe key is `(user_id, op_id)`; one advisory lock per trip so `seq` order equals commit order.
- Money wire format is a JSON integer; convert `bigint` strings to `number` with a safe-integer check at the database boundary only.
- Every command in a plan runs as written; every "free" claim names the compute that makes it true (Workers cannot run long Node jobs or native tools).
- Diagrams show the failure path, not only the happy path.

## Process (avoid fix loops)

1. Read this file, then write the code.
2. Add the test for each rule above in the same change.
3. `npm run check` and `npm run test:db` pass locally.
4. CodeRabbit review. Fix everything medium or above in one pass, add new rows here, review once more.

## Global rules cross-reference

The project `CLAUDE.md` restates the user's global rules (endpoint order, cookies and tokens, encryption, code quality, pre-push gate, CodeRabbit free-only). If a global rule changes, change it there first, then here.

## Web screens
- What comes from a slow outside service is stored in the database and sent with the list; a memory cache is lost at every restart, and one request per card is an N+1.
- Tailwind only generates class names it can read as separate words: in `h()` specs separate classes with spaces, never dots.
- A library's plain CSS beats Tailwind utilities (they sit in a cascade layer). Size a map or widget container with properties the library does not set, and check its measured height in the browser.
- Database changes go in `db/migrations` as files that are safe to run again; `schema.sql` alone never reaches an existing database.
- A custom daisyUI theme needs `--border`, `--size-field` and `--size-selector`, or fields have no border. Look at a screenshot of a form after theme changes.
- Windows refuses paths over 260 characters: the Android build needs the `short-native-paths` plugin. Keep it.
- Offline paths must be tried by restarting the app with no connection straight after signing in, and after signing out and in. Both found data that was never stored or was wiped.
- `npm run dev` does not apply migrations: after adding one, run `npm run db:up` before testing in the browser (tests build their own database, so they pass either way).
- A free outside service can be overloaded or move its files to a new host: keep a second source, do not cache failures, and try the real call once before trusting a mocked test.

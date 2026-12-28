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

| Static pages send `cache-control: no-cache` (or hashed file names), so a release is not mixed with old files | API test |

| Create a session only if the checked password is still current (lock the credential row), so a reset cannot be overtaken | API test |

| Never mark a place open or closed from text the parser does not fully understand | `hours.test.ts` |

- A shared store that is filled before anyone is signed in is charged per caller first, so one caller cannot fill it for everyone.
- A role checked before taking a lock is checked again after it. A row brought over from another database carries nothing sensitive that was not shown, and its account state (confirmed or not) is brought up to date.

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

## Data, migrations and outside services
- What comes from a slow outside service is stored in the database and sent with the list; a memory cache is lost at every restart, and one request per card is an N+1.
- Database changes go in `db/migrations` as files that are safe to run again; `schema.sql` alone never reaches an existing database.
- Windows refuses paths over 260 characters: the Android build needs the `short-native-paths` plugin. Keep it.
- Offline paths must be tried by restarting the app with no connection straight after signing in, and after signing out and in. Both found data that was never stored or was wiped.
- `npm run dev` does not apply migrations: after adding one, run `npm run db:up` before testing by hand (tests build their own database, so they pass either way).
- A free outside service can be overloaded or move its files to a new host: keep a second source, do not cache failures, and try the real call once before trusting a mocked test.

## Phone builds
- `localhost` on a phone is the phone. Test over Wi-Fi with `npm run dev:lan` and `npm run apk`, or over USB with `adb reverse tcp:8787 tcp:8787`. Try the exact way the tester will before calling a build ready.
- A debug APK runs the bundle saved in `android/app/src/main/assets`, and Gradle does not rewrite it. Always build with `npm run apk`.
- Android reads inline (`data:`) images only as base64. Look at every new icon on a device.
- Each phase ships its server part and its screens together, and is signed off only when both work on a device.
- A screen that replaces another keeps every action the old one had: list them before deleting it ("Add to trip" was lost once).
- Removing a client: find what only it completed (an emailed link that opened one of its pages, a policy page the other client links to) and give each a new home before deleting.
- A page that sends `Referrer-Policy: no-referrer` makes its own same-origin POSTs carry `Origin: null`, which the cross-site check refuses.
- When a flow changes, its diagrams change with its text (a sign-up flowchart kept the old path).
- "Which of these is mine" is decided by id, never by matching the content.
- A request that a button depends on shows its failure with a retry; a button that just stays grey tells nobody anything.
- This computer cannot run the Gradle daemon and the emulator comfortably together: run `gradlew --stop` after building. Timeouts seen while it is loaded are checked again without the emulator before being treated as bugs.
- A client must treat a success with an empty body (201, 204) as success. Press every button that writes on a device: type checks cannot see this.
- Turning a protection off asks for the proof again, even inside the unlocked window.
- An id that guards a write against being repeated is derived from what the person saw, or saved on the phone. Kept in screen memory it is lost on reopen, and dropping it after the reply is not enough when the refresh can still show the old state.
- Say what format a stored file has by its name or a version field, never by guessing from its first bytes: encrypted data can start with any byte.
- Load a native view library one way only. An `import` in one file and a `require` of the package in another load two copies, and the app crashes with "two views with the same name". Type checks do not see it: open every changed screen on a device.
- A catch around format detection must not cover the read itself: a failed read taken as "other format" or "empty" lets the next write destroy the data.
- A new password is typed twice. A single hidden field turns one typo into a locked account.
- "Sign out everywhere" reads as a fault right after a password change: offer "sign out other devices" and say this one stays.
- An app lock is asked at app launch and after time away, not only before some screens.
- Every state a button can set has its opposite on the same screen (add and remove, set dates and change them).
- A correct total that people cannot trace looks wrong: show what it is made of.
- Every account or security change goes through `audited()` or `audit()` in the same transaction: action names, never values. An action on an unknown email must not add a query of its own, or timing shows which emails exist.
- A new table gets `created_at`, `updated_at` and the `zz_touch` trigger (`npm run test:db` checks). Append-only triggers must run before it.
- Soft delete (trips, stops, reviews, saved places): a restrictive row rule hides deleted rows from the signed-in role. A query on the service connection, a view or a SECURITY DEFINER function must filter `deleted_at IS NULL` itself.

## From the review of the first web and phone screens
- A change that follows a password check holds the credential row and compares the checked hash again. A reset may have happened in between.
- What recovery removes, it removes in the order that catches a sign-in under way: the things that let someone in (passkeys) first, then the sessions.
- Every "at most N" is counted under a lock held until the insert. Look for all of them when one is found.
- A cache or draft kept on a device or in a page is tied to the account by id, changes hands before the new token is saved, and a request that began under the old account writes nothing.
- A state that others caused (hidden by reports) is stored. Do not work it out from rows that a cascade can delete.
- A form locks its inputs while it saves; read `FormData` before locking, a disabled input is left out.
- A screen marks something as seen only while it is still open.

## From the review of the Android app
- A rule that a later migration tightens is replayed with it: apply all files in one transaction.
- Two paths take the row lock and the advisory lock in one order, and use `FOR NO KEY UPDATE` when rows that reference the locked one are inserted meanwhile.
- A test that must fail without a fix is run once with the fix removed. Keep no copies inside `db/migrations`: every file there is applied.
- Never identify "the last one like this" from a list that is cut off at N.
- A notice is cleared only when the person acknowledges it, and the list is read when it is shown.
- Every screen lies behind the app lock, first-run screens included. Signing out also closes open dialogs.
- A dialog service queues questions and answers every caller once.
- A check that focuses a field runs after the form is unlocked.
- A new sensitive write is added to the sealed routes, and answers with a body.


## From the second review of the Android app
- What is queued is dropped only on an answer from its own route. No session key, an unreadable answer or a refusal in the clear keeps it.
- Every attempt at a write, retries inside a helper too, checks that the account that started it is still signed in. A sign-in that was left stores nothing.
- A missing key is never read as "nothing saved": say what was lost.
- A renamed read address still finds the copy saved under the old one, and a screen copes with the fields that copy lacks.
- A response with balances or UPI ids is read through a sealed route, also when the screen wants only names.
- "Zero net" is not "nothing to pay": payments between pairs can remain.
- A check before an await does not cover it. Ask again inside the step that writes, and store one sign-in at a time.
- Results of the last search are cleared when the words change, not when the next answer arrives.
- A copy saved before a rule changed is not offered for action under the new rule.
- Whatever deletes a notice (signing out) first says that it has not been read, with no names or sums where it shows over the app lock.
- The last check before a replacement and the replacement run without an await between them.
- Deleting an account locks every trip the person is in, not only the ones they own: ownership can be on its way to them.

## From the deployment files

- A command whose `<` reads a root-only file runs wholly as root: `sudo` in front of the program does not open the file.
- A step that drops or overwrites comes after proof that what replaces it can be read.
- Behind a proxy, request limits count by the address the proxy reports, and only the proxy publishes a port.
- A script for cron sets the PATH its tools need.
- A backup run uses its own file name, removes its partial file on failure, and prunes old copies even when the upload fails.
- A restore brings back what was revoked since the backup: before the copy goes live, end sessions, links, passkeys and invites, and keep only passwords the live database still has, and repeat removals and deletions from its log. So every removal and deletion is written to the audit log. It never drops an earlier rollback copy by itself. Take outcomes the live database already decided (who holds a trip now) from it, never work them out again from the backup, and after a break-in apply nothing destructive from its log without a person checking the list.
- A restore guide names what the backup does not hold (keys, settings) and where the copy of it is.

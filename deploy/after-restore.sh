#!/bin/sh
# Run on a restored copy before it goes live: a backup brings back what was revoked after it was made.
# Signs everyone out, drops passkeys, emailed links and trip invites, and gives each account the password the
# live database has for it now. An account with none there has to use "forgot password".
# Usage: sh after-restore.sh         after-restore.sh none   keeps no password (the live ones cannot be trusted)
set -eu
cd "$(dirname "$0")"
mode=${1:-keep}
db() { docker compose exec -T db psql -U postgres -v ON_ERROR_STOP=1 -q "$@"; }
# an older backup has older tables: bring them up to date before cleaning them
docker compose run --rm -T -e PGDATABASE=trailmate_new migrate </dev/null >/dev/null
live() { db -d trailmate -c "COPY ($1) TO STDOUT"; }
passwords='SELECT user_id, password_hash FROM user_credentials'
# the log outlives the account, so it names exactly who deleted theirs
deletions="SELECT DISTINCT user_id FROM audit_log WHERE action = 'account.delete'"
# "none" must work when the live database is broken
if [ "$mode" = none ]; then current=; gone=$(live "$deletions") || gone=; else current=$(live "$passwords"); gone=$(live "$deletions"); fi
{
  cat <<'SQL'
BEGIN;
CREATE TEMP TABLE kept (user_id uuid PRIMARY KEY, password_hash text NOT NULL) ON COMMIT DROP;
COPY kept FROM STDIN;
SQL
  [ -z "$current" ] || printf '%s\n' "$current"
  cat <<'SQL'
\.
CREATE TEMP TABLE gone (user_id uuid PRIMARY KEY) ON COMMIT DROP;
COPY gone FROM STDIN;
SQL
  [ -z "$gone" ] || printf '%s\n' "$gone"
  cat <<'SQL'
\.
DELETE FROM sessions;
DELETE FROM email_tokens;
DELETE FROM webauthn_challenges;
DELETE FROM passkeys;
UPDATE trips SET invite_hash = NULL, invite_expires = NULL;
-- matches no password; "forgot password" replaces it
UPDATE user_credentials SET password_hash = 'AAAAAAAAAAAAAAAAAAAAAA==.';
UPDATE user_credentials c SET password_hash = k.password_hash FROM kept k WHERE k.user_id = c.user_id;
\echo accounts their owners deleted after this backup (delete them again):
SELECT u.email FROM users u JOIN gone g ON g.user_id = u.id;
COMMIT;
SQL
} | db -d trailmate_new

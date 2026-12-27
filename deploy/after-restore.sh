#!/bin/sh
# Run on a restored copy (trailmate_new) before it goes live: a backup brings back what was revoked after it was made.
# Signs everyone out, drops passkeys, emailed links and trip invites, repeats member removals, trip and account
# deletions from the live log, and keeps only passwords the live database has. See apps/api/src/after-restore.ts.
# Usage: sh after-restore.sh         after-restore.sh none   keeps no password (the live ones cannot be trusted)
set -eu
cd "$(dirname "$0")"
# an older backup has older tables: bring them up to date first
docker compose run --rm -T -e PGDATABASE=trailmate_new migrate </dev/null >/dev/null
docker compose run --rm -T --no-deps \
  -e DATABASE_URL=postgres://trailmate_api@db:5432/trailmate_new \
  -e LIVE_DATABASE_URL=postgres://trailmate_api@db:5432/trailmate \
  api node --import tsx src/after-restore.ts "${1:-keep}" </dev/null

#!/bin/sh
# Creates the tables on an empty database, or brings an existing one up to date. Safe to run again.
# Everything is one transaction: an older migration briefly restores a looser view that a newer one tightens.
set -eu
existing=$(psql -v ON_ERROR_STOP=1 -tAc "SELECT to_regclass('public.users') IS NOT NULL")
first=""
[ "$existing" = t ] || first="/db/schema.sql /db/app-role.sql"
for file in $first /db/migrations/*.sql /deploy/api-role.sql; do
  echo "\\i $file"
done | psql -v ON_ERROR_STOP=1 --single-transaction -q
echo "database is up to date"

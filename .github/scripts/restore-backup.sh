#!/usr/bin/env bash
# Restores restore/{roles,schema,data}.sql into the local Supabase database container (schema + data in one transaction).
# On failure it reports only the ERROR lines (no DETAIL/CONTEXT, which can quote row values) because the
# repository and its logs are public, plus the failing statement when it is in roles.sql or schema.sql
# (those hold no member data).
set -u
DB=$(docker ps --filter 'name=supabase_db_' --format '{{.Names}}' | head -1)
[ -n "$DB" ] || { echo "::error title=Restore failed::Local database container not found"; exit 1; }

# The hosted database is a newer Supabase Postgres build than the local test image and adds a table storage
# parameter (pg_attver) the local image doesn't know. Strip it for this test restore only; a restore into a new
# hosted project keeps it. The schema lines involved are shown (schema.sql holds no member data).
if grep -q 'pg_attver' restore/schema.sql; then
  echo "::warning title=schema.sql::Removed the hosted-only table parameter pg_attver from $(grep -c 'pg_attver' restore/schema.sql) line(s) for the test restore. First one: $(grep -m1 'pg_attver' restore/schema.sql | cut -c1-200)"
  perl -0pi -e '
    s/,\s*"?pg_attver"?\s*=\s*(?:\x27[^\x27]*\x27|[^,)\s]+)//g;   # one of several options
    s/"?pg_attver"?\s*=\s*(?:\x27[^\x27]*\x27|[^,)\s]+)\s*,\s*//g; # first of several options
    s/"?pg_attver"?\s*=\s*(?:\x27[^\x27]*\x27|[^,)\s]+)//g;       # the only option
    s/\s+WITH\s*\(\s*\)//g;                                           # CREATE TABLE … ) WITH ()
    s/^ALTER TABLE[^;]*\sSET\s*\(\s*\);\n//mg;                        # ALTER TABLE … SET ()
  ' restore/schema.sql
fi
docker cp restore/. "$DB":/tmp/restore/

psql_local() { docker exec -e PGPASSWORD=postgres "$DB" psql -h localhost -U postgres -d postgres -q "$@"; }

# roles.sql also re-applies settings of Supabase's own roles (authenticator, supabase_realtime_admin, …), which
# `postgres` may not change and which every fresh Supabase database already has. Errors there are reported, not fatal.
psql_local -f /tmp/restore/roles.sql > /dev/null 2> roles-errors.txt
grep 'ERROR:' roles-errors.txt | while IFS= read -r line; do
  echo "::warning title=roles.sql (Supabase-managed role, skipped)::$line"
done

if psql_local --single-transaction -v ON_ERROR_STOP=1 \
     -f /tmp/restore/schema.sql \
     -c 'SET session_replication_role = replica' -f /tmp/restore/data.sql \
     > /dev/null 2> restore-errors.txt; then
  echo "Restore finished without errors"
  exit 0
fi

grep -m3 'ERROR:' restore-errors.txt | while IFS= read -r line; do
  echo "::error title=Restore failed::$line"
  loc=$(printf '%s' "$line" | grep -oE '/tmp/restore/(roles|schema)\.sql:[0-9]+' || true)
  if [ -n "$loc" ]; then
    file="restore/$(basename "${loc%%:*}")"
    n="${loc##*:}"
    start=$(( n > 3 ? n - 3 : 1 ))
    echo "::error title=Statement at $(basename "$file"):$n::$(sed -n "${start},${n}p" "$file" | tr '\n' ' ' | cut -c1-300)"
  fi
done
exit 1

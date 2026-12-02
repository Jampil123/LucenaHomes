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

# Supabase-managed schemas (auth, storage, …) are not in schema.sql: they come from the local image, which can be
# older than the hosted project. Add any table or column the backup's data has but the local image lacks (as text,
# test restore only), so the data — and the row-count check — can still load. Only names are reported.
perl -ne '
  next unless /^COPY\s+(\S+)\s+\((.*)\)\s+FROM\s+stdin;/;
  my ($t, $cols) = ($1, $2);
  my ($s, $n) = map { my $x = $_; $x =~ s/^"|"$//g; $x } split /\./, $t, 2;
  next if $s eq "public";
  print qq{CREATE SCHEMA IF NOT EXISTS "$s"; GRANT USAGE ON SCHEMA "$s" TO postgres;
};
  print qq{DO \$\$BEGIN IF to_regclass(\x27"$s"."$n"\x27) IS NULL THEN CREATE TABLE "$s"."$n" (); GRANT ALL ON TABLE "$s"."$n" TO postgres; RAISE WARNING \x27added table $s.$n\x27; END IF; END\$\$;\n};
  for my $c (split /\s*,\s*/, $cols) {
    $c =~ s/^"|"$//g;
    print qq{DO \$\$BEGIN IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=\x27$s\x27 AND table_name=\x27$n\x27 AND column_name=\x27$c\x27) THEN ALTER TABLE "$s"."$n" ADD COLUMN "$c" text; RAISE WARNING \x27added column $s.$n.$c\x27; END IF; END\$\$;\n};
  }
' restore/data.sql > managed-fixups.sql
docker cp managed-fixups.sql "$DB":/tmp/managed-fixups.sql
# supabase_admin is the local superuser (password "postgres" in the CLI's local stack); postgres may not alter auth.* tables.
if ! docker exec -e PGPASSWORD=postgres "$DB" psql -h localhost -U supabase_admin -d postgres -q -v ON_ERROR_STOP=1 \
       -f /tmp/managed-fixups.sql > /dev/null 2> fixups.txt; then
  echo "::error title=Restore failed::Could not adapt Supabase-managed tables: $(grep -m1 'ERROR:' fixups.txt)"
  exit 1
fi
added=$(grep -oE 'added (table|column) [^ ]+' fixups.txt | sed 's/^added //' | paste -sd, - | cut -c1-500)
[ -n "$added" ] && echo "::warning title=Supabase-managed tables (local image is older)::Added for the test restore: $added"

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

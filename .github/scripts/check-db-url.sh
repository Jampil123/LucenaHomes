#!/usr/bin/env bash
# Checks SUPABASE_DB_URL before any step uses it and reports problems as annotations.
# Never prints the password: it is masked, and only its length and character classes are reported.
set -u
url="${SUPABASE_DB_URL:-}"
fail() { echo "::error title=SUPABASE_DB_URL::$1"; exit 1; }

url="$(printf '%s' "$url" | tr -d '\r\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
case "$url" in
  SUPABASE_DB_URL=*) fail "The secret starts with 'SUPABASE_DB_URL='. Paste only the postgresql://… part." ;;
  \"*|\'*) fail "The secret is wrapped in quotes. Remove them." ;;
  postgresql://*|postgres://*) ;;
  *)
    case "$url" in
      jdbc:*) hint="It is the JDBC string; use the URI one (starts with postgresql://)." ;;
      psql*) hint="It starts with the psql command; paste only the postgresql://… part." ;;
      *host=*|*Host=*) hint="It is in key=value format; use the URI format (postgresql://…)." ;;
      *://*) hint="It starts with '${url%%://*}://' instead of postgresql://." ;;
      *@*pooler.supabase.com*) hint="The postgresql:// at the start is missing." ;;
      *) hint="It has no :// at all — it may be only the password or only the host. Paste the whole connection string." ;;
    esac
    fail "The secret does not start with postgresql:// (it is ${#url} characters long). $hint" ;;
esac

rest="${url#*://}"
creds="${rest%@*}"          # user:password (password may contain '@'; host part is after the LAST '@')
hostpart="${rest##*@}"
user="${creds%%:*}"
pw="${creds#*:}"
[ -n "$pw" ] && echo "::add-mask::$pw"
host="${hostpart%%/*}"; host="${host%%\?*}"
port="${host##*:}"; [ "$port" = "$host" ] && port="(none)"
host="${host%%:*}"

echo "Host: $host"
echo "Port: $port"
echo "User: $user"
echo "Password: ${#pw} characters"

problems=""
[[ "$creds" == "$rest" ]] && problems+="No user:password@ part. "
[[ "$pw" == *"YOUR-PASSWORD"* || "$pw" == *"YOUR_PASSWORD"* ]] && problems+="The password is still the [YOUR-PASSWORD] placeholder. "
[[ "$pw" == \[*\] ]] && problems+="The password is wrapped in [ ]; remove the brackets. "
[[ "$rest" == *@*@* ]] && problems+="The password contains '@' — reset it to letters and digits only (or write @ as %40). "
[[ "$pw" =~ [:/\#\?] ]] && problems+="The password contains : / # or ? — reset it to letters and digits only. "
[[ "$host" == db.*.supabase.co ]] && problems+="This is the Direct connection (IPv6-only, GitHub cannot reach it). Use the Session pooler string from Supabase → Connect. "
[[ "$host" == *pooler.supabase.com && "$user" != postgres.* ]] && problems+="With the pooler the user must be postgres.<project-ref>, not '$user'. "
[[ "$host" == *pooler.supabase.com && "$port" == "6543" ]] && problems+="Port 6543 is the Transaction pooler; use the Session pooler (port 5432). "
[ -n "$problems" ] && fail "Host $host, port $port, user $user. $problems"

command -v psql >/dev/null || { echo "psql not installed; skipping connection test"; exit 0; }
if ! err=$(PGCONNECT_TIMEOUT=15 psql "$url" -tAc 'select 1' 2>&1 >/dev/null); then
  err="${err//$pw/****}"
  fail "Host $host, port $port, user $user — cannot connect: $(printf '%s' "$err" | tr '\n' ' ' | cut -c1-400)"
fi
echo "Connection OK"

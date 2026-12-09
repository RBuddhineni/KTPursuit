#!/usr/bin/env bash
# Run the database tests against a THROWAWAY Postgres database (never production).
#   TEST_DATABASE_URL=postgres://postgres@localhost:5432/ktp_test npm run test:db
# The script creates the Supabase roles if they're missing, applies the migration and runs
# supabase/tests/directory_test.sql inside a transaction that is rolled back.
set -euo pipefail
: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to a throwaway database}"
cd "$(dirname "$0")/.."
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
SQL
export PGOPTIONS="-c client_min_messages=warning"
for f in supabase/migrations/*.sql; do psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"; done
psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/directory_test.sql

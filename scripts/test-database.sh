#!/usr/bin/env bash
# A fresh, isolated cluster: no application connection or secrets are used.
set -euo pipefail
trap 'status=$?; echo "::error title=Disposable database test::failed near test-database.sh line $LINENO (exit $status)"' ERR
project_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$project_root"
pg_bin="${PG_BIN:-$(pg_config --bindir)}"
fixture_dir="$(mktemp -d /tmp/claritauto-db-test.XXXXXX)"
fixture_port="$((55000 + RANDOM % 9000))"
cleanup() {
  "$pg_bin/pg_ctl" -D "$fixture_dir/data" stop -m immediate >/dev/null 2>&1 || true
  rm -rf "$fixture_dir"
}
trap cleanup EXIT
mkdir "$fixture_dir/socket"
"$pg_bin/initdb" -D "$fixture_dir/data" -A trust --no-instructions >/dev/null
"$pg_bin/pg_ctl" -D "$fixture_dir/data" -l "$fixture_dir/server.log" -o "-k $fixture_dir/socket -p $fixture_port -h ''" start >/dev/null
export PGHOST="$fixture_dir/socket" PGPORT="$fixture_port" PGDATABASE=postgres PGUSER="$(id -un)"
node scripts/check-migrations.mjs
"$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f tests/database/supabase-stubs.sql >/dev/null
while IFS= read -r migration; do
  "$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$migration" >/dev/null
done < <(node --input-type=module -e 'import fs from "node:fs"; const j=JSON.parse(fs.readFileSync("drizzle/migrations/meta/_journal.json")); j.entries.forEach(e=>console.log(`drizzle/migrations/${e.tag}.sql`));')
if [[ "${BROWSER_TESTS:-0}" == 1 ]]; then
  ./node_modules/.bin/vitest run --mode browser --config vitest.browser.config.ts
fi
for test_file in tests/database/*.test.sql; do
  if ! "$pg_bin/psql" -X -q -v ON_ERROR_STOP=1 -f "$test_file" >"$fixture_dir/test.log" 2>&1; then
    cat "$fixture_dir/test.log" >&2
    failure="$(tail -n 1 "$fixture_dir/test.log" | tr '\n' ' ')"
    echo "::error title=Database regression failure::$test_file: $failure"
    exit 1
  fi
done
node tests/database/concurrency.test.mjs
# Independently regenerate the catalog contract, then compare it with the committed source.
contract_copy="$fixture_dir/types.ts"
cp src/integrations/supabase/types.ts "$contract_copy"
cp docs/implementation/database-function-hashes.json "$fixture_dir/functions.json"
node scripts/generate-db-types.mjs --function-manifest
if ! cmp -s "$fixture_dir/functions.json" docs/implementation/database-function-hashes.json && [[ "${UPDATE_DB_TYPES:-0}" != 1 ]]; then
  cp "$fixture_dir/functions.json" docs/implementation/database-function-hashes.json
  echo "Database function manifest is stale. Regenerate with UPDATE_DB_TYPES=1." >&2
  echo "::error title=Database function manifest drift::Regenerate the manifest from the migrated disposable database and review the diff."
  exit 1
fi
./node_modules/.bin/prettier --write src/integrations/supabase/types.ts >/dev/null
if ! cmp -s "$contract_copy" src/integrations/supabase/types.ts; then
  if [[ "${UPDATE_DB_TYPES:-0}" != 1 ]]; then
    drift="$(diff -u "$contract_copy" src/integrations/supabase/types.ts || true)"
    echo "$drift"
    cp "$contract_copy" src/integrations/supabase/types.ts
    echo 'Database client types are stale. Run UPDATE_DB_TYPES=1 npm run test:db and review the diff.' >&2
    drift="${drift:0:2500}"
    drift="${drift//'%'/'%25'}"
    drift="${drift//$'\r'/'%0D'}"
    drift="${drift//$'\n'/'%0A'}"
    echo "::error title=Generated database type drift::$drift"
    exit 1
  fi
fi
echo 'Fresh migration bootstrap, database regression tests, and client type contract passed.'

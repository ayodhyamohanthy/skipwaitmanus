#!/usr/bin/env bash
# Deploy-pipeline migrations must be safe to re-run and never destructive.
set -euo pipefail
dir="${1:-drizzle/deploy}"
status=0
shopt -s nullglob
for file in "$dir"/*.sql; do
  name=$(basename "$file")
  [[ "$name" =~ ^[0-9]{4}_[a-z0-9_]+\.sql$ ]] || { echo "::error::$name must be named NNNN_snake_case.sql"; status=1; }
  body=$(sed -e 's/--.*$//' "$file" | tr '[:lower:]' '[:upper:]')
  if grep -Eq '(^|[^A-Z_])(DROP|TRUNCATE|RENAME)[[:space:]]+(TABLE|DATABASE|COLUMN|INDEX)|DELETE[[:space:]]+FROM' <<<"$body"; then echo "::error::$name contains a destructive statement"; status=1; fi
  if grep -Eo 'CREATE[[:space:]]+TABLE[[:space:]]+[^[:space:](]+([[:space:]]+[^[:space:](]+){0,2}' <<<"$body" | grep -Evq 'CREATE[[:space:]]+TABLE[[:space:]]+IF[[:space:]]+NOT[[:space:]]+EXISTS'; then echo "::error::$name: CREATE TABLE must use IF NOT EXISTS"; status=1; fi
  # PROCESS-migration-form-in-ci (owner, 24 Dec 2026): the rule is not decoration. A bare ALTER in the e2e replay stops
  # the migration run at that statement, so every table the head schema declares after it is missing and all four e2e
  # shards fail - that is what 0186 did to main on 35010f472. The production apply path refuses the same form. The
  # message names the file, the line and the statement itself, because "0186 is bare" still leaves the author hunting
  # for which ALTER in a file of them.
  bare=$(awk '{ s=$0; sub(/--.*/, "", s); l=tolower(s); if (l ~ /^[[:space:]]*(alter[[:space:]]+table|create[[:space:]]+(unique[[:space:]]+)?index)/) { sub(/^[[:space:]]+/, "", s); print NR": "s; exit } }' "$file")
  if [ -n "$bare" ]; then echo "::error::$name:$bare -- ALTER TABLE / CREATE INDEX must be guarded by information_schema and run via PREPARE, not bare (see 0065 for the idiom)"; status=1; fi
done
# numeric prefixes must be unique: the runner keys on full filename + sha256,
# but duplicate numbers collide in human review and ordering. Fail loudly.
# Bash 3.2 (macOS's /bin/bash) has no associative arrays, so compare neighbours in the sorted list instead.
prev_prefix=""
prev_name=""
for file in "$dir"/*.sql; do
  name=$(basename "$file")
  prefix=${name%%_*}
  if [[ -n "$prev_prefix" && "$prefix" == "$prev_prefix" ]]; then echo "::error::duplicate migration number $prefix: $name conflicts with $prev_name"; status=1; fi
  prev_prefix=$prefix
  prev_name=$name
done
exit $status

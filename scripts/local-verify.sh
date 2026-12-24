#!/usr/bin/env bash
# LOCAL-VERIFY: run the repo's real unit tests in a sandbox where pnpm can finish.
#
# Why this exists: on the agent sandboxes the checkout lives on a network-backed
# volume while the pnpm store lives on the container filesystem. Hardlinks cannot
# cross those devices (EXDEV), so pnpm falls back to copying ~1,180 packages and
# never finishes. The same install takes about 12 seconds once the tree and the
# store are on the same device.
#
# Usage:
#   scripts/local-verify.sh                          # whole unit suite
#   scripts/local-verify.sh server/companyDirectory.test.ts   # one file
#   scripts/local-verify.sh --typecheck shared/companies.ts   # scoped typecheck
#
# Limits, stated plainly: this sandbox has 1 GB of RAM. `tsc --noEmit` on the
# full tsconfig, and on any server/*.ts file (it pulls db.ts and the whole graph),
# is OOM-killed (exit 137) here. Scoped typecheck of an isolated shared/*.ts
# module does work. Type errors in server code are still found by CI only.
set -euo pipefail

src=$(cd "$(dirname "$0")/.." && pwd)
dst=${LOCAL_VERIFY_DIR:-$HOME/local-verify}
mode=test
if [ "${1:-}" = "--typecheck" ]; then mode=typecheck; shift; fi

echo "source: $src"
echo "target: $dst"
rm -rf "$dst"
git clone -q --no-hardlinks "$src" "$dst"
if ! git -C "$src" diff --quiet 2>/dev/null; then
  git -C "$src" diff | git -C "$dst" apply --whitespace=nowarn \
    || echo "local-verify: note - uncommitted changes were not applied; testing the committed tree"
fi
cd "$dst"

t0=$(date +%s)
pnpm install --frozen-lockfile --ignore-scripts >/dev/null
echo "install: $(( $(date +%s) - t0 ))s"

if [ "$mode" = typecheck ]; then
  if [ "$#" -eq 0 ]; then set -- shared/companies.ts; fi
  t1=$(date +%s)
  set +e
  ./node_modules/.bin/tsc --noEmit --skipLibCheck --target es2022 --module esnext \
    --moduleResolution bundler --jsx react-jsx --strict "$@" > /tmp/local-verify-tsc.log 2>&1
  rc=$?
  set -e
  echo "typecheck: $(( $(date +%s) - t1 ))s rc=$rc"
  if [ "$rc" = 137 ]; then
    echo "local-verify: typecheck was OOM-killed. This sandbox has 1 GB of RAM and $* pulls a graph too large for it."
    echo "local-verify: scoped typecheck works only for isolated modules; full typecheck stays a CI check."
    exit 137
  fi
  cat /tmp/local-verify-tsc.log
  exit "$rc"
fi

t1=$(date +%s)
./node_modules/.bin/vitest run "$@" --maxWorkers=1
echo "tests: $(( $(date +%s) - t1 ))s"

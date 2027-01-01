#!/bin/sh
# CI-clock-forecast (#7988): git on the forecast's shifted clock.
#
# The forecast moves Node's clock forward through scripts/clockForecast.cjs, but git keeps the real
# clock, so a fixture commit made "now" read a day old to the code under test (the picker's 2 h claim
# and landing windows). The workflow links this script as `git` at the front of PATH for the shifted
# vitest step only. It dates a new commit on the shifted clock, keeps any GIT_COMMITTER_DATE or
# GIT_AUTHOR_DATE the caller chose, and execs the real git named by CLOCK_FORECAST_REAL_GIT.
set -eu
real="${CLOCK_FORECAST_REAL_GIT:?CLOCK_FORECAST_REAL_GIT names the real git}"
shift_ms="${CLOCK_FORECAST_SHIFT_MS:-0}"
case "$shift_ms" in
  '' | *[!0-9]*) shift_ms=0 ;;
esac
if [ "$shift_ms" -ne 0 ]; then
  at="$(( $(date +%s) + shift_ms / 1000 )) +0000"
  GIT_COMMITTER_DATE="${GIT_COMMITTER_DATE:-$at}"
  GIT_AUTHOR_DATE="${GIT_AUTHOR_DATE:-$at}"
  export GIT_COMMITTER_DATE GIT_AUTHOR_DATE
fi
exec "$real" "$@"

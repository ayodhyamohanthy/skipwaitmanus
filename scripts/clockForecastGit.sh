#!/bin/sh
# CI-clock-forecast (#7988): git on the forecast's shifted clock.
#
# The forecast moves Node's clock forward through scripts/clockForecast.cjs, but git keeps the real
# clock, so a fixture commit made "now" read a day old to the code under test (the picker's 2 h claim
# and landing windows). This shim dates a new commit on the shifted clock, keeps any
# GIT_COMMITTER_DATE or GIT_AUTHOR_DATE the caller chose, and execs the real git.
#
#   sh scripts/clockForecastGit.sh --install <dir>
#     writes <dir>/git, which runs this shim with the real git's path baked in. Put <dir> first on
#     PATH for the shifted step only. The path is baked in, not looked up on PATH, because fixtures
#     pass only PATH to git or put their own git wrapper in front of it, and a PATH lookup from here
#     would find that wrapper and loop.
set -eu
if [ "${1:-}" = "--install" ]; then
  bin="${2:?usage: clockForecastGit.sh --install <dir>}"
  mkdir -p "$bin"
  bin=$(CDPATH= cd -- "$bin" && pwd -P)
  real_git=$(command -v git)
  case "$real_git" in
    "$bin"/*) echo "clockForecastGit.sh: $bin is already first on PATH; install before adding it" >&2; exit 2 ;;
  esac
  here="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)/$(basename -- "$0")"
  printf '#!/bin/sh\nCLOCK_FORECAST_REAL_GIT=%s\nexport CLOCK_FORECAST_REAL_GIT\nexec %s "$@"\n' "'$real_git'" "'$here'" > "$bin/git"
  chmod +x "$bin/git"
  exit 0
fi
real="${CLOCK_FORECAST_REAL_GIT:?CLOCK_FORECAST_REAL_GIT names the real git; install the shim with --install}"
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

#!/bin/bash
# Pushes the workspace to GitHub every minute without anyone remembering to.
# While it runs, whatever changed in the workspace is mirrored and pushed
# (scripts/github-sync.sh --if-changed), so work that is cut off in the middle
# of a turn is still on GitHub a minute later.
#
#   scripts/github-autosync.sh start      start it if it is not running (safe to repeat)
#   scripts/github-autosync.sh status     is it running, what was pushed last, any failure
#   scripts/github-autosync.sh stop       stop it, and keep it stopped until the next "start"
#   scripts/github-autosync.sh ensure     for hooks: start quietly, print only problems
#   scripts/github-autosync.sh turn-end   for the Stop hook: push now, report a failure once
#
# It stops when the sandbox is restarted or replaced. The hooks in
# .claude/settings.json start it again; CLAUDE.md says to check it at the start
# of every session in case they did not run.
set -uo pipefail

WORKSPACE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SELF="$WORKSPACE/scripts/github-autosync.sh"
SYNC="$WORKSPACE/scripts/github-sync.sh"
STATE="${GH_STATE_DIR:-/home/user/.github-sync}"
PIDFILE="$STATE/autosync.pid"
LOG="$STATE/autosync.log"
STATUS="$STATE/autosync.status"
EXPIRY="$STATE/token-expiry"
PAUSED="$STATE/autosync.paused" # set by "stop": the hooks then leave the loop stopped until "start"
INTERVAL="${GH_AUTOSYNC_SECONDS:-60}"
ENV_FILE="$WORKSPACE/backend/.env"

mkdir -p "$STATE"
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# The loop holds this lock for as long as it lives: the lock, not the pid file,
# says whether it is running, so there is never a second loop.
is_running() {
  ( exec 7>>"$STATE/autosync.loop.lock"; ! flock -n 7 ) 2>/dev/null
}

has_token() {
  [ -n "$(grep -E '^GITHUB_TOKEN=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"'\r ")" ]
}

record() { # record ok|failed "text"
  printf '%s\t%s\t%s\n' "$1" "$(now)" "$(printf '%s' "$2" | tr '\n\t' '  ' | cut -c1-400)" > "$STATUS"
}

# When does the token stop working? GitHub says so in a response header. Asked
# when the loop starts and a few times a day; never printed with the token.
check_expiry() {
  local token expires
  token="$(grep -E '^GITHUB_TOKEN=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"'\r ")"
  [ -n "$token" ] || return 0
  expires="$(curl -s -m 15 -o /dev/null -D - -H "Authorization: Bearer $token" https://api.github.com/user 2>/dev/null \
    | tr -d '\r' | sed -n 's/^github-authentication-token-expiration: //Ip' | head -1)"
  if [ -n "$expires" ]; then printf '%s\n' "$expires" > "$EXPIRY"; fi
}

days_left() {
  local expires secs
  expires="$(cat "$EXPIRY" 2>/dev/null)" || return 1
  [ -n "$expires" ] || return 1
  secs="$(date -u -d "$expires" +%s 2>/dev/null)" || return 1
  echo $(( (secs - $(date -u +%s)) / 86400 ))
}

# One line per problem, nothing when all is well.
problems() {
  local state when text left
  if ! has_token; then
    echo "GitHub sync: GITHUB_TOKEN is missing from backend/.env. Nothing can be pushed. Ask the user for it through the private Env card before any other work."
    return
  fi
  if [ -f "$STATUS" ]; then
    IFS=$'\t' read -r state when text < "$STATUS" || true
    if [ "${state:-}" = "failed" ]; then
      echo "GitHub sync: the last push FAILED at ${when:-?}: ${text:-?} Run scripts/github-sync.sh and fix it before other work."
    fi
  fi
  if left="$(days_left)" && [ "$left" -le 7 ]; then
    echo "GitHub sync: the token stops working in $left day(s) ($(cat "$EXPIRY")). Ask the user for a new one through the private Env card."
  fi
}

start_loop() {
  exec 8>>"$STATE/autosync.start.lock"
  flock -w 10 8 || return 1
  if is_running; then return 0; fi
  if command -v setsid >/dev/null 2>&1; then
    nohup setsid "$SELF" loop >> "$LOG" 2>&1 < /dev/null 8>&- &
  else
    nohup "$SELF" loop >> "$LOG" 2>&1 < /dev/null 8>&- &
  fi
  for _ in $(seq 1 25); do is_running && return 0; sleep 0.2; done
  return 1
}

case "${1:-start}" in
  start)
    rm -f "$PAUSED"
    if is_running; then
      echo "github-autosync: already running (pid $(cat "$PIDFILE" 2>/dev/null)), pushing changes every ${INTERVAL}s"
    elif start_loop; then
      echo "github-autosync: started (pid $(cat "$PIDFILE" 2>/dev/null)), pushing changes every ${INTERVAL}s"
    else
      echo "github-autosync: could not start, see $LOG" >&2
      exit 1
    fi
    problems
    ;;

  ensure)
    if [ -f "$PAUSED" ]; then
      echo "GitHub sync: the every-minute auto-push was stopped by hand. Start it again with scripts/github-autosync.sh start, or push by hand after every change."
    elif ! is_running && ! start_loop; then
      echo "GitHub sync: the every-minute auto-push could not start (see $LOG). Run scripts/github-sync.sh by hand after every change."
    fi
    problems
    exit 0
    ;;

  turn-end)
    input=""
    if [ ! -t 0 ]; then input="$(cat 2>/dev/null || true)"; fi # the hook's JSON
    out="$("$SYNC" --if-changed "vibecode: end of turn $(date -u +%Y-%m-%dT%H:%MZ)" 2>&1)"; rc=$?
    if [ "$rc" -ne 0 ]; then
      record failed "$out"
      # Say so once, so the turn does not end with work that is not on GitHub.
      if ! printf '%s' "$input" | jq -e '.stop_hook_active == true' >/dev/null 2>&1; then
        jq -n --arg reason "The push to GitHub at the end of this turn failed (code $rc): $(printf '%s' "$out" | tr '\n' ' ' | cut -c1-400) The workspace is not fully on GitHub. Fix it with scripts/github-sync.sh, or tell the user plainly, before finishing." \
          '{decision: "block", reason: $reason}'
      fi
    elif [ -n "$out" ]; then
      record ok "$out"
    fi
    exit 0
    ;;

  status)
    rc=0
    if is_running; then
      echo "auto-push: running (pid $(cat "$PIDFILE" 2>/dev/null)), every ${INTERVAL}s"
    else
      echo "auto-push: NOT running (start it with scripts/github-autosync.sh start)"; rc=1
    fi
    if [ -f "$STATUS" ]; then
      IFS=$'\t' read -r state when text < "$STATUS" || true
      echo "last result: ${state:-?} at ${when:-?}: ${text:-}"
    fi
    if [ -d "$STATE/skipwaitmanus/.git" ]; then
      echo "last commit: $(git -C "$STATE/skipwaitmanus" log -1 --format='%h %cd %s' --date=format:'%Y-%m-%d %H:%M UTC' 2>/dev/null | cut -c1-160)"
    fi
    if left="$(days_left)"; then echo "token: works until $(cat "$EXPIRY") ($left days left)"; fi
    problems
    exit "$rc"
    ;;

  stop)
    : > "$PAUSED"
    if is_running; then
      pid="$(cat "$PIDFILE" 2>/dev/null)"
      if [ -n "$pid" ]; then
        pkill -TERM -P "$pid" 2>/dev/null
        kill -TERM "$pid" 2>/dev/null
      fi
      for _ in $(seq 1 25); do is_running || break; sleep 0.2; done
    fi
    if is_running; then echo "github-autosync: still running" >&2; exit 1; fi
    echo "github-autosync: stopped, and the hooks will not start it again until: scripts/github-autosync.sh start"
    ;;

  loop)
    exec 7>>"$STATE/autosync.loop.lock"
    flock -n 7 || exit 0
    echo $$ > "$PIDFILE"
    echo "$(now) auto-push started (pid $$, every ${INTERVAL}s)"
    round=0
    while true; do
      if [ $(( round % 360 )) -eq 0 ]; then check_expiry 7>&-; fi
      round=$(( round + 1 ))
      if [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 1000000 ]; then
        tail -n 300 "$LOG" > "$LOG.keep" 2>/dev/null && cat "$LOG.keep" > "$LOG" && rm -f "$LOG.keep"
      fi
      out="$("$SYNC" --if-changed "vibecode: auto-sync $(date -u +%Y-%m-%dT%H:%MZ)" 2>&1 7>&-)"; rc=$?
      if [ "$rc" -ne 0 ]; then
        echo "$(now) FAILED (code $rc): $out"
        record failed "$out"
      elif [ -n "$out" ]; then
        echo "$(now) $(printf '%s' "$out" | head -1)"
        record ok "$out"
      fi
      sleep "$INTERVAL" 7>&-
    done
    ;;

  *)
    echo "usage: $0 start|status|stop|ensure|turn-end" >&2
    exit 64
    ;;
esac

#!/usr/bin/env bash
# Saves the uncommitted work of a checkout of the SkipWait repo to GitHub every minute.
#
# The workspace has its own every-minute push (github-autosync.sh). A clone of the product repo
# outside the workspace has none: only its commits reach GitHub. This fills that gap without
# touching the checkout: it builds a snapshot commit of the working tree (tracked changes and new
# files, minus what .gitignore ignores) with a throwaway index, and pushes it to
#   vibecode/wip/<name>
# a branch that never gets a pull request, so no CI runs on it. Each snapshot is a child of the
# one before, so the push is always a plain fast-forward: nothing is ever force-pushed.
#
#   scripts/repo-wip-sync.sh start <checkout dir> <name>    # start the loop (one per name)
#   scripts/repo-wip-sync.sh once  <checkout dir> <name>    # one snapshot now
#   scripts/repo-wip-sync.sh status <name>
#   scripts/repo-wip-sync.sh stop  <name>
#
# To get a snapshot back:  git fetch origin vibecode/wip/<name> && git checkout FETCH_HEAD -- .
set -euo pipefail

STATE_DIR="${WIP_STATE_DIR:-/home/user/.github-sync/wip}"
INTERVAL="${WIP_INTERVAL:-60}"
mkdir -p "$STATE_DIR"

cmd="${1:-}"
usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

snapshot() {
  local dir="$1" name="$2" branch="vibecode/wip/$2"
  local idx tree head parent last msg commit
  [ -d "$dir" ] || { echo "wip-sync: no such checkout: $dir"; return 1; }
  head="$(git -C "$dir" rev-parse HEAD)"
  idx="$(mktemp "$STATE_DIR/index.XXXXXX")"
  # Start from the checkout's own index so unchanged files are not hashed again.
  cp "$(git -C "$dir" rev-parse --git-path index)" "$idx" 2>/dev/null || true
  GIT_INDEX_FILE="$idx" git -C "$dir" add -A . >/dev/null 2>&1
  tree="$(GIT_INDEX_FILE="$idx" git -C "$dir" write-tree)"
  rm -f "$idx"
  last="$(cat "$STATE_DIR/$name.tree" 2>/dev/null || true)"
  if [ "$tree" = "$last" ]; then echo "wip-sync: $name unchanged"; return 0; fi
  if [ "$tree" = "$(git -C "$dir" rev-parse 'HEAD^{tree}')" ] && [ -z "$last" ]; then
    echo "wip-sync: $name has nothing uncommitted"; return 0
  fi
  parent="$(cat "$STATE_DIR/$name.tip" 2>/dev/null || true)"
  if [ -z "$parent" ] || ! git -C "$dir" cat-file -e "$parent^{commit}" 2>/dev/null; then
    parent="$(GIT_TERMINAL_PROMPT=0 git -C "$dir" ls-remote origin "refs/heads/$branch" | cut -f1)"
    if [ -n "$parent" ]; then GIT_TERMINAL_PROMPT=0 git -C "$dir" fetch -q origin "$branch" || parent=""; fi
  fi
  msg="wip snapshot of $(git -C "$dir" rev-parse --abbrev-ref HEAD) at $(date -u +%Y-%m-%dT%H:%M:%SZ) (on ${head:0:9}; not for review)"
  if [ -n "$parent" ]; then
    commit="$(git -C "$dir" commit-tree "$tree" -p "$parent" -p "$head" -m "$msg")"
  else
    commit="$(git -C "$dir" commit-tree "$tree" -p "$head" -m "$msg")"
  fi
  if GIT_TERMINAL_PROMPT=0 git -C "$dir" push -q origin "$commit:refs/heads/$branch" 2>"$STATE_DIR/$name.err"; then
    echo "$tree" > "$STATE_DIR/$name.tree"; echo "$commit" > "$STATE_DIR/$name.tip"
    echo "wip-sync: pushed ${commit:0:9} to $branch"
  else
    echo "wip-sync: push failed: $(tail -1 "$STATE_DIR/$name.err" | cut -c1-200)"; return 1
  fi
}

case "$cmd" in
  once)
    [ $# -eq 3 ] || usage
    snapshot "$2" "$3"
    ;;
  loop)
    [ $# -eq 3 ] || usage
    exec 9>"$STATE_DIR/$3.lock"
    flock -n 9 || { echo "wip-sync: $3 already running"; exit 0; }
    echo $$ > "$STATE_DIR/$3.pid"
    while true; do
      { date -u +%Y-%m-%dT%H:%M:%SZ; snapshot "$2" "$3" 2>&1 || true; } | tr '\n' ' ' >> "$STATE_DIR/$3.log"
      echo >> "$STATE_DIR/$3.log"
      sleep "$INTERVAL"
    done
    ;;
  start)
    [ $# -eq 3 ] || usage
    if [ -f "$STATE_DIR/$3.pid" ] && kill -0 "$(cat "$STATE_DIR/$3.pid")" 2>/dev/null; then
      echo "wip-sync: $3 already running (pid $(cat "$STATE_DIR/$3.pid"))"; exit 0
    fi
    nohup setsid "$0" loop "$2" "$3" >/dev/null 2>&1 &
    sleep 1
    echo "wip-sync: started $3 for $2 (every ${INTERVAL}s), branch vibecode/wip/$3"
    ;;
  status)
    [ $# -eq 2 ] || usage
    if [ -f "$STATE_DIR/$2.pid" ] && kill -0 "$(cat "$STATE_DIR/$2.pid")" 2>/dev/null; then
      echo "wip-sync: $2 running (pid $(cat "$STATE_DIR/$2.pid"))"
    else
      echo "wip-sync: $2 not running"
    fi
    tail -2 "$STATE_DIR/$2.log" 2>/dev/null || true
    ;;
  stop)
    [ $# -eq 2 ] || usage
    if [ -f "$STATE_DIR/$2.pid" ]; then kill "$(cat "$STATE_DIR/$2.pid")" 2>/dev/null || true; rm -f "$STATE_DIR/$2.pid"; fi
    echo "wip-sync: stopped $2"
    ;;
  *) usage ;;
esac

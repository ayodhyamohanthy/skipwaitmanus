#!/bin/bash
# Mirrors this Vibecode workspace into the GitHub repo (the project's single
# source of truth) and pushes it. Run after every change:
#
#   scripts/github-sync.sh "what changed"
#   scripts/github-sync.sh --dry-run            # show what would be pushed, push nothing
#   scripts/github-sync.sh --if-changed "..."   # do nothing when no file changed since the last sync
#   scripts/github-sync.sh --mark "a name"      # push; and when the every-minute push already sent it all,
#                                               # still add a named commit, so the history has a point to find
#
# Where it goes: branch $GH_BRANCH of $GH_REPO, folder $GH_FOLDER, the same
# layout the earlier export used (vibecode/<name> branch, design/vibecode-<name>/).
# The branch is based on the repo's main and is only ever added to: no force
# push, nothing outside $GH_FOLDER is touched, main is never pushed. Never open
# a pull request from this branch: CI would then run on every push.
#
# One folder belongs to one workspace. This is the user's second Vibecode
# project; the first one mirrors into design/vibecode-workspace/ on
# vibecode/live-workspace and was still pushing there on 2026-12-10, when both
# used that folder for eight minutes and each push replaced the other's copy.
# So the folder carries this workspace's id (.github-mirror-id), and the sync
# refuses to touch a folder that carries another id, or that someone else
# changed since our last push. GH_ADOPT=1 overrides that once, on purpose.
#
# Never sent: .env files (the repo is public), private keys, databases, logs,
# node_modules, build output, files over 95 MB (GitHub refuses them). The push
# is refused if a secret value from any .env file, or anything shaped like a
# token or private key, shows up in what would be committed.
#
# The clone lives outside the workspace and is rebuilt from GITHUB_TOKEN
# (backend/.env) when the sandbox is replaced. Only one sync runs at a time.
set -euo pipefail

GH_REPO="${GH_REPO:-ayodhyamohanthy/skipwaitmanus}"
GH_BRANCH="${GH_BRANCH:-vibecode/live-workspace-2}"
GH_FOLDER="${GH_FOLDER:-design/vibecode-workspace-2}"
WORKSPACE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLONE="${GH_CLONE:-/home/user/.github-sync/skipwaitmanus}"
STATE_DIR="$(dirname "$CLONE")"
ENV_FILE="$WORKSPACE/backend/.env"

DRY_RUN=0
IF_CHANGED=0
MARK=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --if-changed) IF_CHANGED=1; shift ;;
    --mark) MARK=1; shift ;;
    *) break ;;
  esac
done
MESSAGE="${1:-vibecode: sync workspace}"

# This workspace's id travels with its files (and so into its folder on GitHub).
MIRROR_ID_FILE="$WORKSPACE/.github-mirror-id"
if [ ! -s "$MIRROR_ID_FILE" ]; then cat /proc/sys/kernel/random/uuid > "$MIRROR_ID_FILE"; fi
MIRROR_ID="$(cat "$MIRROR_ID_FILE")"

# What the workspace looks like right now: every file that would be mirrored,
# with its size and change time. Cheap, and needs no network.
fingerprint() {
  (cd "$WORKSPACE" && find . \
    \( -name node_modules -o -name .git -o -name .vibecode -o -name dist -o -name dist-ssr -o -name .build \) -prune \
    -o -type f ! -name '*.log' ! -name '*.db' ! -name '*.db-journal' ! -name '*.sqlite' ! -name '*.sqlite3' \
    ! -name '.env' ! -name '.env.*' -printf '%P\t%s\t%T@\n' 2>/dev/null | LC_ALL=C sort | sha256sum | cut -d' ' -f1)
}
mkdir -p "$STATE_DIR"
FINGERPRINT_FILE="$STATE_DIR/last-synced.fingerprint"
LAST_PUSHED_FILE="$STATE_DIR/last-pushed.$(printf '%s' "$GH_BRANCH" | tr -c 'A-Za-z0-9._-' '_')"
FINGERPRINT="$(fingerprint)"
if [ "$IF_CHANGED" = 1 ] && [ "$(cat "$FINGERPRINT_FILE" 2>/dev/null)" = "$FINGERPRINT" ]; then
  exit 0
fi

token() {
  grep -E '^GITHUB_TOKEN=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"'\r "
}
if [ -z "$(token)" ]; then
  echo "github-sync: GITHUB_TOKEN is missing from backend/.env" >&2
  exit 2
fi

# One sync at a time (the every-minute auto-sync and a manual run can overlap).
exec 9>"$STATE_DIR/sync.lock"
if ! flock -w 300 9; then
  echo "github-sync: another sync has held the lock for 5 minutes, giving up for now" >&2
  exit 4
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# The token is handed to git at use time and never written to git config.
export GH_SYNC_ENV_FILE="$ENV_FILE"
HELPER='!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$(grep -E "^GITHUB_TOKEN=" "$GH_SYNC_ENV_FILE" | head -1 | cut -d= -f2- | tr -d "\"\047\r ")"; }; f'
g() { GIT_TERMINAL_PROMPT=0 git -C "$CLONE" -c credential.helper= -c credential.helper="$HELPER" "$@"; }

URL="${GH_URL:-https://github.com/$GH_REPO.git}" # GH_URL: a stand-in remote, for testing this script
if [ ! -d "$CLONE/.git" ]; then
  mkdir -p "$CLONE"
  git -C "$CLONE" init -q
  g remote add origin "$URL"
  g config remote.origin.promisor true
  g config remote.origin.partialclonefilter blob:none
  g sparse-checkout init --cone
  g config user.name "Claude Code (Vibecode)"
  g config user.email "noreply@anthropic.com"
fi
g sparse-checkout set "$GH_FOLDER"

refuse() {
  echo "github-sync: REFUSED, $1" >&2
  g reset -q
  exit 3
}

# One attempt. Returns 0 when GitHub has the workspace, 10 when GitHub moved
# under us and it is worth trying again, 20 when GitHub cannot be reached.
sync_once() {
  # Start from the branch if it exists on GitHub, otherwise from current main.
  # Only the newest commit is fetched: enough to add one on top of it.
  local rc=0 base tip theirs last
  g ls-remote --exit-code --heads origin "$GH_BRANCH" >/dev/null 2>"$TMP/err" || rc=$?
  case "$rc" in
    0) g fetch -q --depth 1 --filter=blob:none --no-tags origin "+refs/heads/$GH_BRANCH:refs/remotes/origin/$GH_BRANCH" || return 20
       base="origin/$GH_BRANCH" ;;
    2) g fetch -q --depth 1 --filter=blob:none --no-tags origin "+refs/heads/main:refs/remotes/origin/main" || return 20
       base="origin/main" ;;
    *) echo "github-sync: cannot reach GitHub: $(head -3 "$TMP/err")" >&2; return 20 ;;
  esac
  # The clone is only a copy of the workspace: anything left in it by a run
  # that stopped half-way is thrown away, then rebuilt from the workspace.
  g checkout -q -f -B "$GH_BRANCH" "$base"
  tip="$(g rev-parse HEAD)"

  # Is the folder ours? Stop rather than replace somebody else's copy.
  if [ "${GH_ADOPT:-0}" != 1 ] && g cat-file -e "HEAD:$GH_FOLDER" 2>/dev/null; then
    theirs="$(g show "HEAD:$GH_FOLDER/.github-mirror-id" 2>/dev/null || true)"
    if [ "$theirs" != "$MIRROR_ID" ]; then
      echo "github-sync: REFUSED, $GH_FOLDER on $GH_BRANCH is another workspace's copy (its id: ${theirs:-none}; ours: $MIRROR_ID). Use another GH_FOLDER and GH_BRANCH, or GH_ADOPT=1 once if that workspace is retired." >&2
      return 5
    fi
    last="$(cat "$LAST_PUSHED_FILE" 2>/dev/null || true)"
    if [ -n "$last" ] && [ "$last" != "$tip" ] && g cat-file -e "$last:$GH_FOLDER" 2>/dev/null \
      && [ "$(g rev-parse "$last:$GH_FOLDER")" != "$(g rev-parse "HEAD:$GH_FOLDER")" ]; then
      echo "github-sync: REFUSED, someone else changed $GH_FOLDER on $GH_BRANCH since our last push ($(g log -1 --format='%h %an: %s' HEAD | cut -c1-120)). Look at it (git -C $CLONE diff $last HEAD -- $GH_FOLDER), bring what matters into the workspace, then run once with GH_ADOPT=1." >&2
      return 5
    fi
  fi

  mkdir -p "$CLONE/$GH_FOLDER"
  # --checksum: compare what is in the files. Size and time alone miss an edit
  # that keeps a file's size within the second git rewrote the copy here.
  rsync -a --checksum --delete --max-size=95m \
    --exclude '.git/' --exclude 'node_modules/' --exclude '.vibecode/' \
    --include '.env.example' --exclude '.env' --exclude '.env.*' --exclude '*.env' --exclude '.envrc' \
    --exclude '*.pem' --exclude '*.p8' --exclude '*.p12' --exclude '*.key' --exclude '*.jks' --exclude '*.keystore' \
    --exclude 'id_rsa*' --exclude 'id_ed25519*' \
    --exclude '*.log' --exclude 'dist/' --exclude 'dist-ssr/' --exclude '.build/' \
    --exclude '*.db' --exclude '*.db-journal' --exclude '*.sqlite' --exclude '*.sqlite3' \
    --exclude '*.local' --exclude '.DS_Store' --exclude '*.tsbuildinfo' --exclude '.eslintcache' \
    --exclude '.cache/' --exclude 'coverage/' --exclude '*.swp' --exclude '*.pid' --exclude '.idea/' \
    "$WORKSPACE/" "$CLONE/$GH_FOLDER/"

  g add --all -- "$GH_FOLDER"
  # The host repo has its own .gitignore (tmp/, logs, build/, *.bak ...). It must
  # not silently drop workspace files: add whatever only those rules ignore. The
  # workspace's own .gitignore files (inside $GH_FOLDER) still apply.
  : > "$TMP/force"
  {
    g ls-files -z --others --ignored --exclude-standard -- "$GH_FOLDER" \
      | g check-ignore -v -z --stdin 2>/dev/null \
      | while IFS= read -r -d '' src && IFS= read -r -d '' _line && IFS= read -r -d '' _pattern && IFS= read -r -d '' path; do
          case "$src" in "$GH_FOLDER"/*) ;; *) printf '%s\0' "$path" ;; esac
        done > "$TMP/force"
  } || true
  if [ -s "$TMP/force" ]; then
    g --literal-pathspecs add --force --pathspec-from-file="$TMP/force" --pathspec-file-nul
  fi
  # What the workspace's own rules leave out (for example a folder named "logs"
  # or "out" under webapp/ or backend/): reported at the end, never silent.
  { g ls-files --others --ignored --exclude-standard --directory -- "$GH_FOLDER" 2>/dev/null \
      | sed "s#^$GH_FOLDER/##" | head -10 | tr '\n' ' ' > "$TMP/left-out"; } || true

  local unchanged=0
  if g diff --cached --quiet; then
    if [ "$MARK" != 1 ] || [ "$DRY_RUN" = 1 ]; then
      echo "github-sync: nothing new to push ($GH_BRANCH is up to date)"
      if [ "$DRY_RUN" != 1 ]; then echo "$tip" > "$LAST_PUSHED_FILE"; fi
      return 0
    fi
    # --mark: GitHub already has every file. Add a named commit with the same
    # files, so this point in the history can be found by its name.
    unchanged=1
  fi

  # Refuse to publish secrets. The staged changes are written to a file first:
  # a grep that stops at its first match would otherwise break the pipe and
  # hide the match.
  g diff --cached --name-only > "$TMP/names"
  if grep -E '(^|/)\.env($|\.)' "$TMP/names" | grep -v '\.env\.example$' >/dev/null; then
    refuse "an env file is staged"
  fi
  g diff --cached --text --no-color > "$TMP/diff"
  find "$WORKSPACE" -maxdepth 3 -name '.env*' -not -name '.env.example' -not -path '*/node_modules/*' -type f -print0 \
    | xargs -0 -r cat 2>/dev/null \
    | grep -vE '^\s*(#|$)' | cut -d= -f2- | tr -d "\"'\r" \
    | awk 'length($0) >= 16 && $0 !~ /^https?:\/\//' | sort -u > "$TMP/secrets" || true
  if [ -s "$TMP/secrets" ] && grep -a -qF -f "$TMP/secrets" "$TMP/diff"; then
    refuse "a secret value from an env file appears in the files to push"
  fi
  local shapes='github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{36,}|sk-ant-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----'
  if grep -a -E '^\+' "$TMP/diff" | grep -a -E -- "$shapes" > /dev/null; then
    refuse "something shaped like a token or private key appears in the files to push"
  fi

  if [ "$DRY_RUN" = 1 ]; then
    echo "github-sync: dry run, this would be pushed to $GH_BRANCH:"
    g diff --cached --stat | tail -60
    g reset -q
    return 0
  fi

  if [ "$unchanged" = 1 ]; then
    g commit -q --allow-empty -m "$MESSAGE" -m "A named point in the history of $GH_FOLDER: its files are the same as in the commit before this one." \
      -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
  else
    g commit -q -m "$MESSAGE" -m "Synced from the Vibecode workspace into $GH_FOLDER." \
      -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
  fi
  if ! g push -q origin "HEAD:refs/heads/$GH_BRANCH" 2>"$TMP/err"; then
    echo "github-sync: push not accepted: $(grep -v '^hint:' "$TMP/err" | head -5)" >&2
    return 10
  fi
  g rev-parse HEAD > "$LAST_PUSHED_FILE"
  echo "github-sync: pushed $(g rev-parse --short HEAD) to $GH_BRANCH"
  echo "https://github.com/$GH_REPO/tree/$GH_BRANCH/$GH_FOLDER"
}

# Say so when something in the workspace is deliberately not sent.
SKIPPED="$(cd "$WORKSPACE" && find . \( -name node_modules -o -name .git -o -name .vibecode \) -prune -o -type f \
  \( -size +95M -o -name '*.pem' -o -name '*.p8' -o -name '*.p12' -o -name '*.key' -o -name '*.jks' -o -name '*.keystore' \
     -o -name 'id_rsa*' -o -name 'id_ed25519*' \) -print 2>/dev/null | head -20)"
if [ -n "$SKIPPED" ]; then
  { echo "github-sync: NOT sent to GitHub (private keys, or files over 95 MB):"; echo "$SKIPPED" | sed 's/^/  /'; } >&2
fi

status=0
for attempt in 1 2 3; do
  # Not "sync_once || ...": inside such a list bash ignores "set -e", and a
  # failed step (a checkout, a commit) would be followed by the next one.
  set +e
  ( set -e; sync_once )
  status=$?
  set -e
  [ "$status" = 10 ] || break
  echo "github-sync: GitHub changed while pushing, trying again ($attempt of 3)" >&2
  sleep 2
done
if [ "$status" != 0 ]; then
  echo "github-sync: FAILED (code $status). The workspace is NOT on GitHub yet." >&2
  exit "$status"
fi
if [ "$DRY_RUN" != 1 ]; then
  echo "$FINGERPRINT" > "$FINGERPRINT_FILE"
  # Read by scripts/github-autosync.sh: a good sync clears an earlier failure.
  printf 'ok\t%s\tGitHub has the workspace\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE_DIR/autosync.status"
fi
LEFT_OUT="$(cat "$TMP/left-out" 2>/dev/null || true)"
if [ -n "$LEFT_OUT" ]; then
  echo "github-sync: NOT sent, a .gitignore file inside the workspace leaves these out: $LEFT_OUT" >&2
fi

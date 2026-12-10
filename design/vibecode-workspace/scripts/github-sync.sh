#!/bin/bash
# Mirrors this Vibecode workspace into the GitHub repo (the project's single
# source of truth) and pushes it. Run after every change:
#
#   scripts/github-sync.sh "what changed"
#
# Where it goes: branch $GH_BRANCH of $GH_REPO, folder $GH_FOLDER, the same
# layout the earlier export used (vibecode/<name> branch, design/vibecode-<name>/).
# The branch is based on the repo's main and is only ever added to: no force
# push, nothing outside $GH_FOLDER is touched, main is never pushed.
#
# Never sent: .env files (the repo is public), databases, logs, node_modules,
# build output. The push is refused if a secret value from any .env file, or
# anything shaped like a GitHub token, shows up in what would be committed.
#
# The clone lives outside the workspace and is rebuilt from GITHUB_TOKEN
# (backend/.env) when the sandbox is replaced.
set -euo pipefail

GH_REPO="${GH_REPO:-ayodhyamohanthy/skipwaitmanus}"
GH_BRANCH="${GH_BRANCH:-vibecode/live-workspace}"
GH_FOLDER="${GH_FOLDER:-design/vibecode-workspace}"
WORKSPACE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLONE="${GH_CLONE:-/home/user/.github-sync/skipwaitmanus}"
MESSAGE="${1:-vibecode: sync workspace}"
ENV_FILE="$WORKSPACE/backend/.env"

token() {
  grep -E '^GITHUB_TOKEN=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d "\"'\r "
}
if [ -z "$(token)" ]; then
  echo "github-sync: GITHUB_TOKEN is missing from backend/.env" >&2
  exit 2
fi

# The token is handed to git at use time and never written to git config.
export GH_SYNC_ENV_FILE="$ENV_FILE"
HELPER='!f() { test "$1" = get || exit 0; echo username=x-access-token; echo "password=$(grep -E "^GITHUB_TOKEN=" "$GH_SYNC_ENV_FILE" | head -1 | cut -d= -f2- | tr -d "\"\047\r ")"; }; f'
g() { GIT_TERMINAL_PROMPT=0 git -C "$CLONE" -c credential.helper= -c credential.helper="$HELPER" "$@"; }

URL="https://github.com/$GH_REPO.git"
if [ ! -d "$CLONE/.git" ]; then
  mkdir -p "$CLONE"
  git -C "$CLONE" init -q
  g remote add origin "$URL"
  g config remote.origin.promisor true
  g config remote.origin.partialclonefilter blob:none
  g sparse-checkout init --cone
  g sparse-checkout set "$GH_FOLDER"
  g config user.name "Claude Code (Vibecode)"
  g config user.email "noreply@anthropic.com"
fi

# Start from the branch if it exists on GitHub, otherwise from current main.
if g ls-remote --exit-code --heads origin "$GH_BRANCH" >/dev/null 2>&1; then
  g fetch -q --filter=blob:none --no-tags origin "+refs/heads/$GH_BRANCH:refs/remotes/origin/$GH_BRANCH"
  BASE="origin/$GH_BRANCH"
else
  g fetch -q --filter=blob:none --no-tags origin "+refs/heads/main:refs/remotes/origin/main"
  BASE="origin/main"
fi
g checkout -q -B "$GH_BRANCH" "$BASE"

mkdir -p "$CLONE/$GH_FOLDER"
rsync -a --delete \
  --exclude '.git/' --exclude 'node_modules/' --exclude '.vibecode/' \
  --include '.env.example' --exclude '.env' --exclude '.env.*' \
  --exclude '*.log' --exclude 'dist/' --exclude 'dist-ssr/' --exclude '.build/' \
  --exclude '*.db' --exclude '*.db-journal' --exclude '*.sqlite' --exclude '*.sqlite3' \
  --exclude '*.local' --exclude '.DS_Store' \
  "$WORKSPACE/" "$CLONE/$GH_FOLDER/"

g add --all -- "$GH_FOLDER"

if g diff --cached --quiet; then
  echo "github-sync: nothing new to push ($GH_BRANCH is up to date)"
  exit 0
fi

# Refuse to publish secrets.
if g diff --cached --name-only | grep -E '(^|/)\.env($|\.)' | grep -v '\.env\.example$' >/dev/null; then
  echo "github-sync: REFUSED, an env file is staged" >&2
  g reset -q; exit 3
fi
SECRETS_FILE="$(mktemp)"; trap 'rm -f "$SECRETS_FILE"' EXIT
find "$WORKSPACE" -maxdepth 3 -name '.env*' -not -name '.env.example' -not -path '*/node_modules/*' -type f -print0 \
  | xargs -0 -r cat 2>/dev/null \
  | grep -vE '^\s*(#|$)' | cut -d= -f2- | tr -d "\"'\r" \
  | awk 'length($0) >= 16 && $0 !~ /^https?:\/\//' | sort -u > "$SECRETS_FILE" || true
if [ -s "$SECRETS_FILE" ] && g diff --cached | grep -qF -f "$SECRETS_FILE"; then
  echo "github-sync: REFUSED, a secret value from an env file appears in the files to push" >&2
  g reset -q; exit 3
fi
if g diff --cached | grep -E '^\+' | grep -qE 'github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{36,}'; then
  echo "github-sync: REFUSED, something shaped like a GitHub token appears in the files to push" >&2
  g reset -q; exit 3
fi

g commit -q -m "$MESSAGE" -m "Synced from the Vibecode workspace into $GH_FOLDER." \
  -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
g push -q origin "HEAD:refs/heads/$GH_BRANCH"
echo "github-sync: pushed $(g rev-parse --short HEAD) to $GH_BRANCH"
echo "https://github.com/$GH_REPO/tree/$GH_BRANCH/$GH_FOLDER"

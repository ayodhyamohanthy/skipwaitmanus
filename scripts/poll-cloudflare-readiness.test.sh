#!/usr/bin/env bash
set -euo pipefail
. scripts/poll-cloudflare-readiness.sh
# Virtual millisecond clock for these cases: the poll's own clock degrades to whole seconds on macOS and the stubbed
# curl forks make each attempt's wall time vary with machine load, so the same sequence could fit three attempts or
# two. Advancing time only through sleep keeps the exit codes and the timeout messages deterministic.
NOW_MS=0
now_ms(){ echo "$NOW_MS"; }
sleep(){ NOW_MS=$((NOW_MS + 1000 * ${1%.*})); }
D=$(mktemp -d);trap 'rm -rf "$D"' EXIT
cat >"$D/curl" <<'SH'
#!/usr/bin/env bash
n=$(cat "$SEQ/count" 2>/dev/null||echo 0);n=$((n+1));echo $n>"$SEQ/count";line=$(sed -n "${n}p" "$SEQ/data");[ -n "$line" ]||line=$(tail -1 "$SEQ/data");IFS='|' read -r status type sha state <<<"$line";args=("$@");for((i=0;i<${#args[@]};i++));do [[ ${args[i]} == -D ]]&&h=${args[i+1]};[[ ${args[i]} == -o ]]&&b=${args[i+1]};done;printf 'HTTP/2 %s\ncontent-type: %s\n' "$status" "$type">"$h";if [[ $type == application/json* ]];then printf '{"service":"skipwait-api","commitSha":"%s","state":"%s"}' "$sha" "$state">"$b";else echo '<html>bad</html>'>"$b";fi
SH
chmod +x "$D/curl";export PATH="$D:$PATH" READY_INTERVAL_SECONDS=1 READY_TIMEOUT_SECONDS=3 SEQ="$D/seq";mkdir "$SEQ"
run(){ : >"$SEQ/count";printf '%s\n' "$1">"$SEQ/data";set +e;poll_cloudflare_readiness x good >/dev/null;r=$?;set -e;[[ $r == "$2" ]];}
run $'503|application/json|old|reconciling\n503|application/json|good|reconciling\n200|application/json|good|ready' 0
run '200|text/html|good|ready' 3
run '503|application/json|good|failed' 3
run '503|application/json|old|reconciling' 1
# DEPLOY-rollback-outcome-truth (D-170000): a timeout whose last answer was HTTP 200 state=ready on another sha names
# the expected sha instead of reading as a readiness failure.
: >"$SEQ/count";printf '%s\n' '200|application/json|other|ready'>"$SEQ/data"
set +e;out=$(poll_cloudflare_readiness x good);r=$?;set -e
[[ $r == 4 ]] || exit 1
grep -q 'identity mismatch' <<<"$out"
grep -q 'not the expected good' <<<"$out"
grep -q 'sha=other' <<<"$out"
# DEPLOY-verdict-names-what-happened (30 Dec 2026): the caller decides the verdict from what it sees, and only the
# "failed" verdict may roll back. These cases use real commits from this repository.
head_commit=$(git rev-parse HEAD)
parent_commit=$(git rev-parse HEAD~1)
[[ "$(classify_deploy_identity "$head_commit" "$head_commit" "")" == converged ]] || exit 1
[[ "$(classify_deploy_identity "$head_commit" "$head_commit" "$parent_commit")" == shipped ]] || exit 1
[[ "$(classify_deploy_identity "$parent_commit" "$head_commit" "$parent_commit")" == superseded ]] || exit 1
[[ "$(classify_deploy_identity "$head_commit" "$parent_commit" "$parent_commit")" == failed ]] || exit 1
[[ "$(classify_deploy_identity "$head_commit" "" "")" == failed ]] || exit 1
echo ok

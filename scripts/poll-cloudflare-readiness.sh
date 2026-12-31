#!/usr/bin/env bash
# Portable millisecond clock: GNU date supports %N, BSD/macOS date prints it
# literally (breaking arithmetic under set -e), so degrade to seconds there.
now_ms(){ local ms; ms=$(date +%s%3N 2>/dev/null); case "$ms" in *N) echo $(( $(date +%s) * 1000 )) ;; *) echo "$ms" ;; esac; }
poll_cloudflare_readiness(){
  # PAY-readiness-poll (owner, 22 Dec 2026): the new release starts serving when Cloudflare finishes, not on our poll
  # grid. Measured on run 50901398839: the served sha flipped at elapsed 358s, and a fixed 30s interval meant up to 30s
  # of that was pure waiting on the grid. READY_INTERVAL_SECONDS pins a fixed interval when set (tests do); unset, the
  # interval starts tight while the old release is still serving and backs off. The ceiling and the assertion are
  # unchanged: success still requires HTTP 200, state=ready and the served sha equal to the expected one, never a 200.
  # DEPLOY-version-override: an optional third argument is a header the request must carry. The gated deploy
  # uses it to reach a version that is in the deployment at 0% of traffic, so the new release can prove itself
  # before it takes a single visitor.
  local url="$1" expected="$2" extra_header="${3:-}" timeout="${READY_TIMEOUT_SECONDS:-360}" interval="${READY_INTERVAL_SECONDS:-0}" start_ms deadline_ms attempt=0 last_status=000 last_sha= last_state=
  start_ms=$(now_ms);deadline_ms=$((start_ms+timeout*1000))
  while (( $(now_ms) < deadline_ms ));do
    attempt=$((attempt+1));local headers body status content_type retry_after service sha state rc=0
    headers=$(mktemp);body=$(mktemp)
    if [[ -n "$extra_header" ]]; then curl -sS --max-time 20 -H "$extra_header" -D "$headers" -o "$body" "$url" || rc=$?; else curl -sS --max-time 20 -D "$headers" -o "$body" "$url" || rc=$?; fi
    status=$(awk 'toupper($1)~/^HTTP\//{s=$2}END{print s+0}' "$headers");content_type=$(awk -F': *' 'tolower($1)=="content-type"{print tolower($2)}' "$headers"|tr -d '\r'|tail -1);retry_after=$(awk -F': *' 'tolower($1)=="retry-after"{print $2}' "$headers"|tr -d '\r'|tail -1)
    if ((rc==0)) && [[ "$content_type" == application/json* ]] && jq -e 'type=="object" and (.service|type=="string") and (.commitSha|type=="string") and (.state|type=="string")' "$body" >/dev/null 2>&1;then
      service=$(jq -r .service "$body");sha=$(jq -r .commitSha "$body");state=$(jq -r .state "$body");last_sha=$sha;last_state=$state;last_status=$status
      # DEPLOY-validating-window (28 Dec 2026): a not-ready answer carries the validation attempt that failed, its
      # connect time and how many connections the database was holding, so the window names its own reason here
      # instead of being inferred later from the backoff schedule.
      why=""
      if jq -e 'has("attempt")' "$body" >/dev/null 2>&1;then
        why=" attempt=$(jq -r .attempt "$body") reason=$(jq -r .reason "$body") dbMs=$(jq -r .dbMs "$body") connections=$(jq -r .connections "$body")"
      fi
      echo "Runtime readiness attempt=$attempt elapsed=$((($(now_ms)-start_ms)/1000))s HTTP=$status service=$service sha=${sha:0:12} state=$state$why"
      [[ "$service" == skipwait-api ]]||{ echo '::error::Unexpected readiness service/schema';rm -f "$headers" "$body";return 3;}
      [[ "$state" == failed && "$sha" == "$expected" ]]&&{ echo '::error::Expected runtime reported failed';rm -f "$headers" "$body";return 3;}
      [[ "$status" == 200 && "$sha" == "$expected" && "$state" == ready ]]&&{ rm -f "$headers" "$body";return 0;}
      [[ "$status" == 503 || "$sha" != "$expected" || "$state" == reconciling || "$state" == failed ]]||{ echo '::error::Unexpected readiness state';rm -f "$headers" "$body";return 3;}
    elif ((rc==0)) && [[ "$status" == 401 || "$status" == 403 || "$status" == 200 ]];then echo "::error::Invalid readiness response HTTP=$status content-type=${content_type:-missing}";rm -f "$headers" "$body";return 3
    else echo "Runtime readiness attempt=$attempt elapsed=$((($(now_ms)-start_ms)/1000))s HTTP=${status:-000} transient"
    fi
    rm -f "$headers" "$body";(( $(now_ms) >= deadline_ms ))&&break
    local elapsed=$((($(now_ms)-start_ms)/1000)) delay
    if ((interval>0));then delay=$interval
    elif ((elapsed<30));then delay=3
    elif ((elapsed<90));then delay=10
    else delay=20
    fi
    [[ "$retry_after" =~ ^[0-9]+$ ]]&&delay=$retry_after;((delay>60))&&delay=60;((delay<1))&&delay=1;sleep "$delay"
  done
  # DEPLOY-rollback-outcome-truth (D-170000): a timeout whose last answer was HTTP 200 state=ready on another sha
  # is an identity mismatch, not a readiness failure; name the sha it was waiting for.
  # DEPLOY-verdict-names-what-happened (30 Dec 2026): an identity mismatch is not a readiness failure and must not be
  # read as one. It returns its own code (4) so the caller can say what actually happened - superseded by a newer
  # release, converged, or genuinely failed - before anything considers a rollback. Run 52746053695 failed and tried to
  # roll production back to a release older than the one it was serving because "not my target" was read as "wrong".
  if [[ "$last_status" == 200 && "$last_state" == ready && "$last_sha" != "$expected" ]];then
    echo "::error::Readiness identity mismatch after ${timeout}s attempts=$attempt: production answers HTTP 200 state=ready sha=${last_sha:0:12}, not the expected ${expected:0:12}";return 4
  fi
  echo "::error::Readiness timeout after ${timeout}s attempts=$attempt finalHTTP=$last_status sha=${last_sha:0:12} state=$last_state";return 1
}

# DEPLOY-verdict-names-what-happened (30 Dec 2026): compute what happened, then decide the verdict from it. Four
# outcomes, named rather than inferred from an exit code:
#   shipped    production serves this run's target and did not before it started
#   converged  production already served this run's target when it started; nothing new was deployed
#   superseded production serves a commit that this run's target is an ancestor of - a newer release won
#   failed     production serves something older or unrelated: the only case that may roll back or go red
# Ancestry is read from the checkout; when either commit is unknown it falls back to failed rather than guessing.
classify_deploy_identity(){
  local expected="$1" served="$2" before="${3:-}"
  if [[ -z "$served" ]]; then echo failed; return; fi
  if [[ "$served" == "$expected" ]]; then
    if [[ -n "$before" && "$before" != "$expected" ]]; then echo shipped; else echo converged; fi
    return
  fi
  if git cat-file -e "${expected}^{commit}" 2>/dev/null && git cat-file -e "${served}^{commit}" 2>/dev/null; then
    if git merge-base --is-ancestor "$expected" "$served" 2>/dev/null; then echo superseded; return; fi
  fi
  echo failed
}

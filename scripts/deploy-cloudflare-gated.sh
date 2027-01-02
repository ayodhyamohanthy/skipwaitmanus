#!/usr/bin/env bash
# Deploy the API so a visitor never meets a half-started release.
#
# What went wrong without this (measured 22 Dec 2026): `wrangler deploy` sets the new version to 100% of
# traffic the moment it returns, and Cloudflare's own documentation says container images roll out after
# that - "Worker code goes live on deploy before any application-wide Container rollout finishes". Our
# Worker also names the container instance by release (`skipwaitmanus-api-${releaseOf(env)}` in
# src/worker.ts), so every deploy asks for a brand-new, cold container while the previous release's
# container is the warm one. The readiness gate that followed was an acceptance check on traffic that had
# already been served, not a gate on it: at 20:07 a single merge produced 130 pages on the 503 fallback and
# 47 with no answer at all, and nothing rolled back.
#
# The order below keeps the old version serving until the new one has answered its own sha:
#   1. upload the new version with the release's secrets - it serves nothing
#   2. put it in the deployment at 0% of traffic, old version still at 100%
#   3. request the readiness endpoint through a version override, which reaches the new version at 0% and
#      starts its container. An answer from the old version is "not ready yet", never a failure.
#   4. only when the new version answers its own sha, promote it to 100%, leaving the old one at 0% so a
#      rollback is one command.
#   5. if step 3 never succeeds, leave the old version at 100% and fail the run. No visitor reached the new
#      version, so the cost of a bad release is a deploy that did not happen.
#
# The override header is proven, not assumed: on 22 Dec a scratch Worker served version A at 100% and
# version B at 0%, a plain request answered A on five of five calls, and a request carrying
# `Cloudflare-Workers-Version-Overrides: canary-vo-check="<B>"` answered B on ten of ten after propagation.
# Propagation matters: for roughly forty seconds after the 0% deployment, some edge locations ignored the
# override and answered with the old version. That is why step 3 polls rather than testing once.
set -euo pipefail
: "${EXPECTED_SHA:?}" "${CLOUDFLARE_API_TOKEN:?}" "${CLOUDFLARE_ACCOUNT_ID:?}"

READY_URL=https://skipwait.me/api/health/ready
WORKER_NAME=skipwaitmanus
# Pinned in devDependencies (DEPLOY-wrangler-pinned): `npx wrangler` used to resolve whatever was latest at
# deploy time, so the toolchain could change between two deploys with nothing in the repo recording it.
WRANGLER=${WRANGLER:-npx --no-install wrangler}
# How long the new version may take to answer its own sha before we give up on it and leave the old one live.
WARM_TIMEOUT_SECONDS=${WARM_TIMEOUT_SECONDS:-1800}
# DEPLOY-incident-8218 (incident #8218): wrangler's container roll-out on the full-deploy path can answer
# APPLICATION_NOT_FOUND right after the partial config edit (an API error while the deployment is updated).
# That exact failure is retried a bounded number of times; any other wrangler failure fails the run once.
DEPLOY_ROLLOUT_ATTEMPTS=${DEPLOY_ROLLOUT_ATTEMPTS:-3}
DEPLOY_ROLLOUT_RETRY_SECONDS=${DEPLOY_ROLLOUT_RETRY_SECONDS:-15}

. "$(dirname "$0")/poll-cloudflare-readiness.sh"

head=$(git rev-parse HEAD)
[[ "$head" == "$EXPECTED_SHA" ]] || { echo '::error::Checked-out HEAD differs from expected SHA'; exit 3; }
stamped=$(node -e 'let s=require("fs").readFileSync("wrangler.jsonc","utf8");let m=s.match(/"API_RELEASE":\s*"([^"]+)"/);process.stdout.write(m?.[1]||"")')
[[ "$stamped" == "$EXPECTED_SHA" ]] || { echo '::error::Stamped API_RELEASE mismatch'; exit 3; }

# OPS-deploy-secrets-file (D-369): secrets ride the release. Cloudflare refuses a separate secret edit
# (API 10215) while a Workers Builds branch preview is the newest version. `--secrets-file` uploads them with
# this version instead; it is additive, so a secret not in the file is kept. Values never reach the log.
secrets_dir=$(mktemp -d)
trap 'rm -rf "$secrets_dir"' EXIT
secrets_file="$secrets_dir/secrets.json"
node "$(dirname "$0")/build-deploy-secrets.mjs" "$secrets_file"

# DEPLOY-probe-the-product (coordinator, 22 Dec 2026): /api/health/ready answered 200 for release 008a46c8 at
# 21:19 while /api/company-seo/directory/<slug> was serving 503 and pages were hanging. The health endpoint checks
# that the container is up and the schema reconciled; it never touches the path that breaks, so gating a deploy on
# it is gating on the container's opinion of itself. This probe asks the product instead: a real company-jobs route
# that has to answer 200 with a body, and a real page that must not be the stale fallback.
#
# DEPLOY-probe-companies-too (coordinator, 22:49): the 22:41 cutover leaked 312 of 316 company pages, and at 22:46
# /api/company-seo/directory/sigmoid took 15.5s and returned 503 while /api/companies took 6.9s. The directory route
# was already probed here, but /api/companies was only read for a slug and its own answer was never asserted - so a
# cold container that could serve the list slowly or not at all still passed this gate. Both routes are now required,
# through the version override, so a 200 here is the new version answering and not the old one still at 100%.
poll_product(){
  local base="$1" hdr="${2:-}" timeout="${PRODUCT_TIMEOUT_SECONDS:-600}" start=$SECONDS slug code ccode rows out delay=10
  while (( SECONDS - start < timeout )); do
    # The list is the slowest of the three routes and the one a cold start reaches first: it has to answer 200 with
    # rows before anything else in this probe counts, because the directory route is read from it.
    ccode=$(curl -sS -o "$secrets_dir/companies.json" -w '%{http_code}' --max-time 30 ${hdr:+-H "$hdr"} "$base/api/companies" 2>/dev/null || echo 000)
    out=$(node -e 'const fs=require("fs");let j={};try{j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch{};const rows=Array.isArray(j)?j:(j.companies||j.items||[]);process.stdout.write(rows.length+" "+String(rows[0]?.slug||""))' "$secrets_dir/companies.json" 2>/dev/null || echo "0 ")
    rows=${out%% *}
    slug=${out#* }
    if [[ "$ccode" != 200 || "${rows:-0}" == 0 ]]; then
      echo "product probe: /api/companies HTTP=$ccode rows=${rows:-0} (waiting)"
      sleep "$delay"
      delay=$(( delay * 2 > 60 ? 60 : delay * 2 ))
      continue
    fi
    code=$(curl -sS -o "$secrets_dir/dir.json" -w '%{http_code}' --max-time 25 ${hdr:+-H "$hdr"} "$base/api/company-seo/directory/$slug" 2>/dev/null || echo 000)
    if [[ "$code" == 200 ]] && node -e 'const p=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(p&&typeof p==="object"&&Object.keys(p).length>0?0:1)' "$secrets_dir/dir.json" 2>/dev/null; then
      echo "product probe: /api/companies 200 with $rows rows and /api/company-seo/directory/$slug 200 with a body after $((SECONDS-start))s"
      PRODUCT_SLUG="$slug"
      return 0
    fi
    echo "product probe: /api/company-seo/directory/$slug HTTP=$code (waiting)"
    sleep "$delay"
    delay=$(( delay * 2 > 60 ? 60 : delay * 2 ))
  done
  echo "::error::The company list and a real company-jobs route did not both answer within ${timeout}s; this is the path a health check does not cover"
  return 1
}

# BUG-8037: the post-promotion page read used to be one curl, and one 503 while the promoted container converged
# rolled production back (Deploy API runs 52345162378, 52541399508, 52590641181, 52746053695, 53185752612: each ended
# with production ready on the promoted sha, the rollback not taking, and a false "Deploy failed" incident holding
# every landing). A release that cannot serve the page still fails here: it must answer a fresh 200 at least once in
# PAGE_PROBE_ATTEMPTS reads on poll_product's backoff (10 20 40 60 s from PAGE_PROBE_DELAY_SECONDS). Leaves page_code,
# page_stale and page_attempts.
probe_live_page(){
  local url="$1" attempts="${PAGE_PROBE_ATTEMPTS:-5}" delay="${PAGE_PROBE_DELAY_SECONDS:-10}" headers="$secrets_dir/page.h"
  page_attempts=0
  while (( page_attempts < attempts )); do
    page_attempts=$(( page_attempts + 1 ))
    page_stale=""
    : > "$headers"
    page_code=$(curl -sS -D "$headers" -o "$secrets_dir/page.html" -w '%{http_code}' --max-time 25 "$url" || echo 000)
    if [[ -s "$headers" ]] && grep -qi '^x-skipwait-stale: 1' "$headers"; then page_stale=1; fi
    if [[ "$page_code" == "200" && -z "$page_stale" ]]; then
      echo "page probe: $url answered 200 on read $page_attempts of $attempts"
      return 0
    fi
    echo "page probe: $url answered $page_code${page_stale:+ (stale fallback)} on read $page_attempts of $attempts"
    (( page_attempts < attempts )) || break
    sleep "$delay"
    delay=$(( delay * 2 > 60 ? 60 : delay * 2 ))
  done
  return 1
}

json_field() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(String((j.versions||[]).map(v=>v.version_id).filter(Boolean)[0]||""))}catch{process.stdout.write("")}})'; }

serving_version_id(){ $WRANGLER deployments status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const vs=j.versions||[];const full=vs.find(v=>Number(v.percentage)===100)||vs[0];process.stdout.write(String(full?.version_id||""))}catch{process.stdout.write("")}})'; }
current=$(serving_version_id)
[[ -n "$current" ]] || { echo '::error::Could not read the version serving production; refusing to deploy blind'; exit 3; }
echo "production serves version $current; uploading release $EXPECTED_SHA"

# DEPLOY-container-image-needs-deploy (23 Dec 2026): a versions-based rollout cannot roll a container image.
# Wrangler says so itself at upload time - "Container configuration changes (such as image, max_instances, etc.)
# will not be gradually rolled out with versions. These changes will only take effect after running `deploy`" -
# and the 19:54 run for ee6a703ec proved it: 91 readiness attempts over 1800s, every 200 carrying the OLD sha
# a4f3ebfaa, every other answer HTTP 500, production left on the old version. The image bakes commit-sha.txt
# (Dockerfile `COPY commit-sha.txt`), which the workflow writes from the resolve-target output, so a release whose
# commit differs from the sha production already answers is a release whose image differs. That comparison is the
# test for which path to take; it reads two facts and guesses at nothing.
production_sha(){
  local body
  body=$(curl -sS --max-time 20 https://skipwait.me/api/health 2>/dev/null || true)
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(String(JSON.parse(s).commitSha||""))}catch{process.stdout.write("")}})' <<<"$body"
}

before_sha=$(production_sha)
if [[ -n "$before_sha" && "$before_sha" == "$EXPECTED_SHA" ]]; then
  image_changes=0
  echo "production already answers $EXPECTED_SHA, so the image is the one that is live; the versions path can carry this release"
else
  image_changes=1
  echo "production answers ${before_sha:-nothing}, not $EXPECTED_SHA, so this release changes the container image; it needs a full deploy"
fi

# Read the readiness answer production gives right now into live_status / live_sha / live_state.
read_live_readiness(){
  local file answer
  file=$(mktemp)
  live_status=$(curl -sS --max-time 20 -o "$file" -w '%{http_code}' "$READY_URL" 2>/dev/null || echo 000)
  answer=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let j={};try{j=JSON.parse(s)}catch{};process.stdout.write(String(j.commitSha||"-")+" "+String(j.state||"-"))})' <"$file" 2>/dev/null || echo '- -')
  rm -f "$file"
  live_sha=${answer%% *}; live_state=${answer#* }
}

# A rollback that is described is not a rollback. This one re-states the version that was serving before the run,
# then requires production to answer the sha it answered before the run - the old container's own sha - before it
# calls the rollback done. If the container does not come back, the run says exactly that instead of claiming a
# recovery it did not get, because a version rollback restores worker code and only `deploy` moves containers.
#
# DEPLOY-incident-8031 (incident #8031): on the image-change (full deploy) path a versions rollout cannot move the
# container image at all. Never issue one there and never announce a rollback that cannot happen: read what
# production answers and state the true outcome - the promoted release still serving, the previous release still
# answering, or an unknown state that needs rollback.yml (a real image rollback).
rollback_to_current(){
  local reason="$1"
  if (( image_changes )); then
    read_live_readiness
    if [[ "$live_status" == 200 && "$live_state" == ready && "$live_sha" == "$EXPECTED_SHA" ]]; then
      echo "::error::${reason}; no rollback was issued because a versions rollout cannot move a container image; production is still serving the promoted release $EXPECTED_SHA (state ready); it is still healthy at the readiness endpoint"
      exit 1
    fi
    if [[ "$live_status" == 200 && "$live_state" == ready && -n "$before_sha" && "$live_sha" == "$before_sha" ]]; then
      echo "::error::${reason}; no rollback was issued; production is still answering the previous release $before_sha (state ready), not the promoted $EXPECTED_SHA; a versions rollout cannot move a container image"
      exit 1
    fi
    echo "::error::${reason}; no rollback was issued because a versions rollout cannot move a container image; production answers HTTP ${live_status:-000} sha ${live_sha} state ${live_state}; Re-deploy the previous release with rollback.yml"
    exit 1
  fi
  echo "::error::${reason}; rolling production back to version $current"
  $WRANGLER versions deploy "${current}@100%" -y || echo '::warning::Could not re-state the previous version at 100%'
  if [[ -z "$before_sha" ]]; then
    echo '::error::No pre-deploy sha was read, so the rollback cannot be verified; production state is unknown. Re-deploy the previous release with rollback.yml'
    exit 1
  fi
  if READY_TIMEOUT_SECONDS="${ROLLBACK_TIMEOUT_SECONDS:-600}" poll_cloudflare_readiness "$READY_URL" "$before_sha"; then
    echo "::notice::Rollback verified: production answers $before_sha again on version $current"
    exit 1
  fi
  # DEPLOY-rollback-outcome-truth (D-170000, incidents #6845/#6911): the poll timed out on `before_sha`, so it proved
  # nothing about what production serves now. Read the answer before reporting: a versions rollback cannot move a
  # container image, so production may still be answering the promoted EXPECTED_SHA, healthy - telling an operator
  # to re-deploy the previous release then would take a healthy production backwards.
  read_live_readiness
  if [[ "$live_status" == 200 && "$live_state" == ready && "$live_sha" == "$EXPECTED_SHA" ]]; then
    echo "::error::Rollback to $current did not take: production is still answering the promoted release $EXPECTED_SHA (state ready), not the previous $before_sha. Nothing was rolled back; check before re-deploying the previous release"
    exit 1
  fi
  if [[ "$live_status" == 200 && "$live_state" == ready && "$live_sha" == "$before_sha" ]]; then
    echo "::notice::Rollback verified: production answers $before_sha again on version $current"
    exit 1
  fi
  echo "::error::Rollback to $current was issued but production does not answer $before_sha; production answers HTTP ${live_status:-000} sha ${live_sha} state ${live_state}; the container image may still be the new one. Re-deploy the previous release with rollback.yml"
  exit 1
}

# DEPLOY-two-paths: the versions path below is kept for the one release it can carry - a commit production already
# serves, where the image is byte-identical and nothing needs rolling. Every other release takes the full deploy,
# because only `deploy` applies a container image change.
deploy_versions_path(){
  echo "versions path: this release does not change the container image, so it can be warmed at 0% and promoted"
  # 1. Upload. This creates a version and serves none of it.
  upload_log="$secrets_dir/upload.log"
  set +e
  $WRANGLER versions upload --secrets-file "$secrets_file" 2>&1 | tee "$upload_log"
  upload_status=${PIPESTATUS[0]}
  set -e
  (( upload_status == 0 )) || { echo '::error::wrangler versions upload failed; production unchanged'; exit "$upload_status"; }

  new=$(grep -oE 'Version ID:[[:space:]]*[0-9a-f-]{36}' "$upload_log" | tail -1 | grep -oE '[0-9a-f-]{36}' || true)
  [[ -n "$new" ]] || new=$($WRANGLER versions list --json | json_field)
  [[ -n "$new" ]] || { echo '::error::Could not read the uploaded version id; production unchanged'; exit 3; }
  [[ "$new" != "$current" ]] || { echo '::error::Upload produced the version already serving; refusing to continue'; exit 3; }
  echo "uploaded version $new (serving 0%)"

  # 2. Put it in the deployment at 0%: the override can reach it, ordinary traffic cannot.
  $WRANGLER versions deploy "${current}@100%" "${new}@0%" -y

  # 3. Warm it through the override. The poll treats an old-version answer as "not ready", which is exactly
  # what an edge location that has not yet received the 0% deployment will send.
  if ! READY_TIMEOUT_SECONDS="$WARM_TIMEOUT_SECONDS" poll_cloudflare_readiness "$READY_URL" "$EXPECTED_SHA" "Cloudflare-Workers-Version-Overrides: ${WORKER_NAME}=\"${new}\""; then
    rollback_to_current "Release $EXPECTED_SHA never answered its own sha on version $new"
  fi
  echo "version $new answered $EXPECTED_SHA at 0% of traffic"
  # The health endpoint is not the product. The new version must also answer a real company-jobs route before it
  # takes a visitor.
  poll_product "https://skipwait.me" "Cloudflare-Workers-Version-Overrides: ${WORKER_NAME}=\"${new}\"" \
    || rollback_to_current "Release $EXPECTED_SHA answered its health endpoint but not a real company-jobs route"

  # 4. Promote, keeping the previous version in the deployment at 0% so a rollback is one command.
  $WRANGLER versions deploy "${new}@100%" "${current}@0%" -y

  # 4b. Apply triggers (routes, custom domains, crons). `versions deploy` deliberately does not touch them, so a
  # deploy that edits wrangler.jsonc routes would otherwise ship code without its route. The tolerance below is
  # carried over unchanged from the old single-shot script: a zone-scoped token can create the one configured route
  # and then fail while listing all zone routes, and only that exact partial-trigger failure is forgiven - the
  # exact-SHA readiness gate and the direct-origin probe below still have to pass afterwards.
  deploy_triggers(){
    local log="$secrets_dir/triggers.log" status
    set +e
    $WRANGLER triggers deploy 2>&1 | tee "$log"
    status=${PIPESTATUS[0]}
    set -e
    if [[ $status -eq 0 ]]; then return 0; fi
    if grep -q "Uploaded skipwaitmanus" "$log" \
      && grep -Eq "SUCCESS.*Modified application skipwaitmanus-api|no changes skipwaitmanus-api" "$log" \
      && grep -Eq "Applied changes|No changes to be made" "$log" \
      && grep -q "/workers/routes" "$log" \
      && grep -q "Authentication error \[code: 10000\]" "$log" \
      && grep -q '"workers_dev": false' wrangler.jsonc \
      && grep -q '"pattern": "skipwait.me/api/\*"' wrangler.jsonc; then
      echo "::warning::Wrangler could not list all zone routes after applying the configured trigger; deferring acceptance to canonical exact-SHA and direct-origin gates"
      return 0
    fi
    return "$status"
  }
  deploy_triggers
}

deploy_full_path(){
  echo "full deploy path: a container image change only takes effect through wrangler deploy, not through a version rollout"
  # --containers-rollout immediate: the gate below checks the new container's own sha, so the container has to be the
  # one answering when the poll runs. `deploy` also applies the routes and crons that a version rollout leaves alone,
  # which is why no separate triggers step runs on this path.
  #
  # DEPLOY-incident-8218 (incident #8218, run 53263914351): after the config edit wrangler's roll-out call can throw
  # APPLICATION_NOT_FOUND for `skipwaitmanus-api` while the deployment is still being updated - a transient API
  # answer, not a bad image. Retry that exact failure a bounded number of times. Every other wrangler failure is
  # the run's own and exits once with wrangler's status; when the attempts are spent, say what failed and what
  # production still answers, and claim no rollback (a versions rollout cannot move a container image).
  local attempt=1 log status
  while :; do
    log="$secrets_dir/full-deploy-attempt${attempt}.log"
    set +e
    $WRANGLER deploy --secrets-file "$secrets_file" --containers-rollout immediate 2>&1 | tee "$log"
    status=${PIPESTATUS[0]}
    set -e
    if (( status == 0 )); then break; fi
    if ! grep -q 'Error rolling out application "skipwaitmanus-api":' "$log" || ! grep -q 'APPLICATION_NOT_FOUND' "$log"; then
      exit "$status"
    fi
    if (( attempt < DEPLOY_ROLLOUT_ATTEMPTS )); then
      echo "::warning::wrangler deploy attempt ${attempt} of ${DEPLOY_ROLLOUT_ATTEMPTS} failed rolling out skipwaitmanus-api (APPLICATION_NOT_FOUND); retrying in ${DEPLOY_ROLLOUT_RETRY_SECONDS}s"
      attempt=$(( attempt + 1 ))
      sleep "$DEPLOY_ROLLOUT_RETRY_SECONDS"
      continue
    fi
    read_live_readiness
    echo "::error::wrangler deploy failed rolling out skipwaitmanus-api after ${attempt} attempt(s): Error rolling out application \"skipwaitmanus-api\": APPLICATION_NOT_FOUND; no rollback was issued because a versions rollout cannot move a container image; production answers HTTP ${live_status:-000} sha ${live_sha} state ${live_state}"
    exit "$status"
  done
  new=$(serving_version_id)
  echo "full deploy done; production now serves version ${new:-unknown}"
}

if (( image_changes )); then
  deploy_full_path
else
  deploy_versions_path
fi

# 5. The acceptance gate on real traffic, unchanged in what it demands.
set +e
READY_TIMEOUT_SECONDS="${READY_TIMEOUT_SECONDS:-1800}" poll_cloudflare_readiness "$READY_URL" "$EXPECTED_SHA"
ready_status=$?
set -e
# DEPLOY-verdict-names-what-happened (30 Dec 2026): an identity mismatch at the acceptance gate is not a failed
# deploy. Decide what happened before anything considers a rollback: a newer release winning is a success, not a
# reason to roll production backwards.
if (( ready_status == 4 )); then
  served_now=$(curl -sS --max-time 20 "$READY_URL" | jq -r '.commitSha // empty' 2>/dev/null || true)
  verdict=$(classify_deploy_identity "$EXPECTED_SHA" "$served_now" "${before_sha:-}")
  case "$verdict" in
    superseded)
      echo "::notice::Deploy verdict: superseded by a newer release - production serves ${served_now:0:12}, which carries $EXPECTED_SHA; nothing to verify and no rollback"
      exit 0;;
    converged)
      echo "::notice::Deploy verdict: converged, nothing new - production already served $EXPECTED_SHA before this run"
      exit 0;;
    *)
      echo "::warning::Deploy verdict: failed to reach its own target - production serves ${served_now:0:12} and $EXPECTED_SHA is not an ancestor of it"
      rollback_to_current "Release $EXPECTED_SHA never answered its own sha on the promoted release (readiness gate after deploy)";;
  esac
fi
if (( ready_status == 0 )); then
  direct_status=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 https://skipwaitmanus.ayodhya-711.workers.dev/api/health/ready || true)
  [[ "$direct_status" == "404" ]] || { echo "::error::Public workers.dev origin returned $direct_status, expected 404"; exit 3; }
  # A real page, not just the API: and it must not be the stale fallback the edge serves when a read fails.
  # BUG-8037: one sample is not a verdict. Read the page again on the product probe's schedule before rolling back.
  if ! probe_live_page "https://skipwait.me/explore/${PRODUCT_SLUG:-stripe}"; then
    rollback_to_current "Release $EXPECTED_SHA is promoted but /explore/${PRODUCT_SLUG:-stripe} answered $page_code${page_stale:+ as the stale fallback} on all $page_attempts reads"
  fi
  echo "::notice::Release $EXPECTED_SHA is live${new:+ on version $new}; the previous version $current is the rollback target"
  exit 0
fi
rollback_to_current "Release $EXPECTED_SHA never answered its own sha on the promoted release (readiness gate after deploy)"

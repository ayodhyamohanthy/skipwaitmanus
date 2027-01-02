#!/usr/bin/env bash
# DEPLOY-asset-negative-cache (28 Dec 2026): a 404 for an asset path is cached at the edge under the /assets/*
# immutable rule, so one request for a hash a colo does not have yet poisons that colo for a year. On 28 Dec IAD
# answered 404 cf-cache-status HIT age 6930 for three hashes the origin and every other colo served 200, and every
# cold visitor at that colo got a document pointing at files the edge refused.
#
# The publish is the moment a new hash set exists, so the purge belongs here, and it purges everything: the poisoned
# set is whatever each colo happened to see first, which is not a list anyone can enumerate.
#
# Zone Cache Purge is a permission of its own, separate from the Pages write this token already performs. If it is
# missing the API answers 401/403 (403/9109 for a token that has the zone but not the permission) and this script
# says so in one line, because that is the fact a person needs.
#
# DEPLOY-purge-fatal (28 Dec 2026): the token now carries Zone:Read + Zone Cache Purge scoped to skipwait.me, and run
# #2813 printed the success notice - which only prints on HTTP 200 with success:true - so the 401 on #2812 was
# propagation lag, not a failed permission change. Every failure path below is fatal again, and the workflow step no
# longer carries continue-on-error, because the whole of incident #6248 was a warning nobody saw: a purge that cannot
# run ships a stale 404 and the deploy reports success. A purge outage must fail the deploy.
#
# Exit 4 for every failure, and a missing token is one of them on purpose: an unset secret in a job that expects it is
# a misconfiguration, not an exemption.
set -euo pipefail
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  echo "::error::Cannot purge skipwait.me: CLOUDFLARE_API_TOKEN is not set for this job, so any cached 404 stays cached. The deploy fails here on purpose (see #6248)."
  exit 4
fi
ZONE_NAME=${ZONE_NAME:-skipwait.me}
API=https://api.cloudflare.com/client/v4

zone_id=${CLOUDFLARE_ZONE_ID:-}
if [[ -z "$zone_id" ]]; then
  lookup=$(curl -sS -w '\n%{http_code}' -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "$API/zones?name=$ZONE_NAME")
  body=$(printf '%s' "$lookup" | sed '$d'); code=$(printf '%s' "$lookup" | tail -1)
  zone_id=$(printf '%s' "$body" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);process.stdout.write(String((j.result||[])[0]?.id||""))}catch{process.stdout.write("")}})')
  if [[ -z "$zone_id" ]]; then
    echo "::error::Cannot resolve the zone for $ZONE_NAME (HTTP $code). Purge needs Zone:Read and Zone Cache Purge on the Cloudflare token; the Pages write permission alone does not include either. Nothing was purged, so a cached 404 can outlive this deploy (see #6248)."
    printf '%s\n' "$body" | head -c 600
    exit 4
  fi
fi

response=$(curl -sS -w '\n%{http_code}' -X POST "$API/zones/$zone_id/purge_cache" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'Content-Type: application/json' \
  --data '{"purge_everything":true}')
body=$(printf '%s' "$response" | sed '$d'); code=$(printf '%s' "$response" | tail -1)
if [[ "$code" == "200" ]] && printf '%s' "$body" | grep -q '"success":true'; then
  echo "::notice::Purged the whole cache for $ZONE_NAME after publishing, so a stale 404 cannot outlive the deploy"
  exit 0
fi
echo "::error::Cache purge failed for $ZONE_NAME (HTTP $code). Without the purge a poisoned colo keeps any 404 it cached for an asset, so the deploy would report success while a visitor still sees the old page. Failing the deploy instead (see #6248)."
printf '%s\n' "$body" | head -c 600
exit 4
